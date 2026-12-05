/** 故事只加载回环服务与内嵌资源，健康检查和截图共用相同的网络边界。 */
export const restrictStoryNetwork = (page) =>
  page.route("**/*", (route) => {
    const { hostname, protocol } = new URL(route.request().url());
    return hostname === "127.0.0.1" || hostname === "localhost" || protocol === "data:"
      ? route.continue()
      : route.abort();
  });
