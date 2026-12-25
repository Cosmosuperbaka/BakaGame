import type { Meta, StoryObj } from "@storybook/react-vite";
import { Skeleton } from "./Skeleton";

/** 内容还没到时的占位块：尺寸照真实内容给，只呼吸、不扫光。 */
const meta = {
  title: "UI/Skeleton",
  component: Skeleton,
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "一行标题加一行说明",
  render: () => (
    <div className="grid w-80 gap-2 rounded-md border bg-card p-4">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-3 w-64" />
    </div>
  ),
};
