import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";

interface RoleChoiceProps {
  value: "player" | "referee" | "capture";
  disabled: boolean;
  onChange: (role: RoleChoiceProps["value"]) => void;
}

export function CEEPrivateMatchRoleChoice({ value, disabled, onChange }: RoleChoiceProps) {
  return (
    <Select
      value={value}
      disabled={disabled}
      onValueChange={(role) => {
        if (role === "player" || role === "referee" || role === "capture") onChange(role);
      }}
    >
      <SelectTrigger id="cee-match-role">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="player">选手</SelectItem>
        <SelectItem value="referee">裁判</SelectItem>
        <SelectItem value="capture">主播</SelectItem>
      </SelectContent>
    </Select>
  );
}
