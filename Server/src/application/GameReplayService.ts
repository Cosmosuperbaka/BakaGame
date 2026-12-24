import { buildCEEFeedback } from "../domain/CEERules";
import { AppError } from "../domain/Errors";
import type {
  GameReplayListItem,
  GameReplayRepository,
  StoredGameRecordRound,
} from "../infrastructure/db/GameRecordRepository";
import {
  ceeRankedTier,
  createCEERankedSettings,
  createDefaultCEESettings,
  type CEECharacterView,
  type CEEGuess,
  type CEEImageSize,
  type CEERankedTierId,
  type CEESettings,
  type GameId,
  type GameReplay,
  type GameReplayItem,
  type GameReplayRound,
  type RankedReplay,
  type SongReplayAudio,
} from "../shared/Index";
import type { CEERankedStore } from "./CEERankedStore";
import {
  ceeReplayCharacterIds,
  ceeReplayRules,
  projectCEERound,
  projectFakerRound,
  projectSongRound,
  recordedAnimeId,
  recordedSong,
} from "./GameReplay";
import { ReplayCharacters, type ReplayCharacterSource } from "./ReplayCharacters";
import { ReplaySongs, type ReplaySongsOptions } from "./ReplaySongs";

export interface GameReplayServiceOptions {
  records: GameReplayRepository;
  ranked: Pick<CEERankedStore, "getSeriesAudit">;
  characters: ReplayCharacterSource;
  songs: ReplaySongsOptions;
}

/** 无权查看与不存在用同一句话：不能靠报错分辨一局是否真的有过。 */
const notFound = () => new AppError("NOT_FOUND", "没有可查看的对局回放");

/** 题库里已经没有的角色：名字照记录，其余一律「未知」，不替它编。 */
const unknownCharacter = (id: number, name: string): CEECharacterView => ({
  id,
  name,
  nameCn: name,
  gender: "?",
  popularity: -1,
  summary: "",
  appearances: [],
  highestRating: -1,
  earliestAppearance: -1,
  latestAppearance: -1,
  subjectTags: [],
  characterTags: [],
  voiceActors: [],
  metaTags: [],
  comparisonAppearances: [],
  extraTags: [],
});

/** 同场的人与得分，只算本人参加过的回合：来之前、走之后房间里发生的事与他无关。 */
function standingsOf(
  rounds: GameReplayListItem["rounds"],
  userId: string
): GameReplayItem["players"] {
  const seats = new Map<string, GameReplayItem["players"][number]>();
  for (const { players } of rounds)
    for (const player of players) {
      const seat = seats.get(player.playerId);
      seats.set(player.playerId, {
        name: player.name,
        score: (seat?.score ?? 0) + player.score,
        self: seat?.self || player.userId === userId,
      });
    }
  return [...seats.values()].sort((left, right) => right.score - left.score);
}

/** 玩家回看自己打过的对局：逐回合核对身份，猜角色的反馈由题库现算。 */
export class GameReplayService {
  private readonly characters: ReplayCharacters;
  private readonly songs: ReplaySongs;

  constructor(private readonly options: GameReplayServiceOptions) {
    this.characters = new ReplayCharacters(options.characters);
    this.songs = new ReplaySongs(options.songs);
  }

  async list(
    userId: string,
    page: { game?: GameId; limit: number; offset: number }
  ): Promise<{ items: GameReplayItem[]; total: number }> {
    const { items, total } = await this.options.records.listReplays({ ...page, userId });
    return {
      total,
      items: items.map(({ id, game, roomId, rounds }) => ({
        id,
        game,
        roomId,
        roundCount: rounds.length,
        startedAt: Math.min(...rounds.map(({ startedAt }) => startedAt.getTime())),
        endedAt: Math.max(...rounds.map(({ endedAt }) => endedAt.getTime())),
        players: standingsOf(rounds, userId),
      })),
    };
  }

  async get(userId: string, id: string): Promise<GameReplay> {
    const found = await this.options.records.listReplayRounds(id, userId);
    if (!found) throw notFound();
    return {
      id,
      game: found.game,
      roomId: found.roomId,
      rounds: found.rounds.map((round) => ({
        number: round.number,
        startedAt: round.startedAt.getTime(),
        endedAt: round.endedAt.getTime(),
        players: round.playerCount,
      })),
    };
  }

  async round(userId: string, id: string, roundNumber: number): Promise<GameReplayRound> {
    const found = await this.options.records.getReplayRound(id, userId, roundNumber);
    if (!found) throw notFound();
    switch (found.game) {
      case "faker":
        return projectFakerRound(found.round);
      case "song":
        return this.songs.withCovers(userId, projectSongRound(found.round), {
          song: recordedSong(found.round)?.id,
          anime: recordedAnimeId(found.round),
        });
      case "cee":
        return this.ceeRound(found.round);
    }
  }

  async songAudio(
    userId: string,
    id: string,
    roundNumber: number,
    fresh: boolean
  ): Promise<SongReplayAudio> {
    const found = await this.options.records.getReplayRound(id, userId, roundNumber);
    const song = found?.game === "song" ? recordedSong(found.round) : null;
    if (!song) throw notFound();
    return this.songs.open(userId, song, fresh);
  }

  async ranked(userId: string, seriesId: string): Promise<RankedReplay> {
    const audit = await this.options.ranked.getSeriesAudit(seriesId);
    const self = audit?.players.find((player) => player.userId === userId);
    const opponent = audit?.players.find((player) => player.seat !== self?.seat);
    if (!audit || !self || !opponent) throw notFound();
    const tier = ceeRankedTier(audit.series.tier as CEERankedTierId);
    const settings = createCEERankedSettings(tier, new Date(audit.series.startedAt).getFullYear());
    const names = new Map<number, string>();
    for (const game of audit.games) names.set(game.answerCharacterId, game.answerName);
    for (const guess of audit.guesses) names.set(guess.characterId, guess.characterName);
    const cast = await this.characters.cast([...names.keys()], settings);
    const characterOf = (id: number) => cast.get(id) ?? unknownCharacter(id, names.get(id) ?? "");
    return {
      seriesId,
      endedAt: audit.series.endedAt,
      tier: { id: tier.id, name: tier.name },
      self: { name: self.name, points: self.points },
      opponent: {
        name: opponent.name,
        points: opponent.points,
        isBot: opponent.botPersona !== null,
      },
      games: audit.games.map((game) => {
        const answer = characterOf(game.answerCharacterId);
        const guessesOf = (seat: { seat: 0 | 1; name: string }): CEEGuess[] =>
          audit.guesses
            .filter((guess) => guess.gameNumber === game.number && guess.seat === seat.seat)
            .map((guess) => {
              const character = characterOf(guess.characterId);
              const feedback = buildCEEFeedback(character, answer, settings);
              return {
                id: `${game.number}-${guess.seat}-${guess.attempt}`,
                playerId: `seat-${guess.seat}`,
                playerName: seat.name,
                character: {
                  id: character.id,
                  name: character.name,
                  nameCn: character.nameCn,
                  imageUrl: character.imageUrl,
                },
                correct: guess.correct,
                partial: !guess.correct && feedback.sharedAppearances.length > 0,
                syncRound: 0,
                createdAt: guess.createdAt,
                feedback,
              };
            });
        return {
          number: game.number,
          startedAt: game.startedAt,
          endedAt: game.endedAt,
          answer,
          winner:
            game.winnerSeat === null ? null : game.winnerSeat === self.seat ? "self" : "opponent",
          reason: game.endReason,
          overtime: game.overtime,
          guesses: guessesOf(self),
          opponentGuesses: guessesOf(opponent),
        };
      }),
    };
  }

  characterImage(characterId: number, size: CEEImageSize): Promise<string | null> {
    return this.characters.image(characterId, size);
  }

  private async ceeRound(round: StoredGameRecordRound): Promise<GameReplayRound> {
    const rules = ceeReplayRules(round);
    const settings: CEESettings = { ...createDefaultCEESettings(), ...rules };
    const cast = await this.characters.cast(ceeReplayCharacterIds(round), settings);
    return projectCEERound(round, {
      character: (id) => cast.get(id),
      feedback: rules && ((guess, answer) => buildCEEFeedback(guess, answer, settings)),
    });
  }
}
