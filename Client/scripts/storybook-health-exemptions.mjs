// 故事健康检查的豁免清单：只放过「已知且有意」的报错，比如故事本身就在演示错误态。
// 每条都要填写故事编号、浏览器资源地址、报错文本片段和理由；资源地址可相对于静态服务器。
// 清单应当尽量为空：能改好的故事一律改故事，不要往这里加。

// 这几个故事都输入了完整 QQ 号，组件据此去站外 qlogo 取头像；故事自己就写明「截图环境拦掉外网，
// 头像按取不到落回同尺寸的占位圆」，所以被拦下的那条资源报错是预期结果，不是故事失效。
const QQ_AVATAR_BLOCKED = {
  resource: "https://q1.qlogo.cn/g?b=qq&nk=123456789&s=100",
  fragment: "net::ERR_FAILED",
  reason: "登录弹窗按故事内的 QQ 号取站外头像，检查环境拦掉请求后头像应落回占位圆",
};

export const EXEMPTIONS = [
  { id: "账号-logindialog--identified", ...QQ_AVATAR_BLOCKED },
  { id: "账号-logindialog--sending", ...QQ_AVATAR_BLOCKED },
  { id: "账号-logindialog--send-failed", ...QQ_AVATAR_BLOCKED },
  { id: "账号-logindialog--code-step", ...QQ_AVATAR_BLOCKED },
  { id: "账号-logindialog--register", ...QQ_AVATAR_BLOCKED },
  { id: "账号-logindialog--register-empty", ...QQ_AVATAR_BLOCKED },
];
