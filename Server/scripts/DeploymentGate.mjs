// 只消费同仓主分支推送已经完成的后端检查。浏览器、客户端与壳作业独立报告结果。
export const SERVER_JOB = "Server CI";
export const BACKEND_GATE_JOBS = [
  "Shutdown Smoke",
  "Docs Check",
  "Format Check",
  "Dependency Audit",
  "Knip",
];

/** 只转发已生效的单届窗口。输入走环境变量，拒绝换行与 shell 片段，报错不带值。 */
export function deploymentRatingWindow(value, now = Date.now()) {
  if (value === undefined || value === "") return "";
  const parsed = /^([23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8})@([1-9]\d{12})(?:-([1-9]\d{12}))?$/.exec(
    value
  );
  if (
    !parsed ||
    Number(parsed[2]) > now ||
    (parsed[3] && (Number(parsed[3]) <= Number(parsed[2]) || Number(parsed[3]) > now))
  )
    throw new Error("无效的赛事 Rating 发布配置");
  return value;
}

export function deploymentRevision(run, jobs, repository) {
  if (
    run.path !== ".github/workflows/ci.yml" ||
    run.name !== "CI" ||
    run.event !== "push" ||
    run.head_branch !== "main" ||
    run.head_repository?.full_name !== repository ||
    !/^[0-9a-f]{40}$/.test(run.head_sha ?? "")
  )
    return null;

  for (const name of [SERVER_JOB, ...BACKEND_GATE_JOBS]) {
    const matches = jobs.filter((job) => job.name === name);
    if (matches.length !== 1 || matches[0].status !== "completed") return null;
    const { conclusion } = matches[0];
    if (conclusion !== "success" && !(name === "Knip" && conclusion === "skipped")) return null;
  }
  return run.head_sha;
}

/** 只在两端一起改时给前端留出构建时间。以推送的 CI 创建时间为准，重跑不重新计时。 */
export function deploymentWaitMs(createdAt, mixed, now = Date.now()) {
  const elapsed = now - Date.parse(createdAt);
  // 门禁之后还有锁校验、依赖准备、停机与就绪探针。只补足剩余时间，时钟异常就不等。
  return mixed && elapsed >= 0 ? Math.max(0, 78_000 - elapsed) : 0;
}

/** 使用各作业最近一次结果，单独重跑失败作业时仍能核验同一修订。 */
export async function verifiedRevisionOfRun(github, repo, run) {
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
    ...repo,
    run_id: run.id,
    filter: "latest",
    per_page: 100,
  });
  return deploymentRevision(run, jobs, `${repo.owner}/${repo.repo}`);
}
