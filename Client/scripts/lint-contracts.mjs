import tseslint from "typescript-eslint";

// 保留原有的 TS 规则。共享入口允许类型引用与按需加载，只禁止静态引入运行时值。
export default {
  meta: { name: "contracts" },
  rules: {
    "no-restricted-imports": tseslint.plugin.rules["no-restricted-imports"],
    // 分块自愈重载可能取消导入。保留原来对 ImportExpression 直接父节点的检查。
    "recover-chunks": {
      meta: { type: "problem", schema: [] },
      create(context) {
        return {
          ImportExpression(node) {
            if (node.parent.type !== "ArrowFunctionExpression") {
              context.report({
                node,
                message:
                  "动态导入请写成 loadChunk(() => import(...))：自愈重载时被取消的导入会解析成 undefined。",
              });
            }
          },
        };
      },
    },
  },
};
