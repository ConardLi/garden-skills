# 分享链接（可选）

把交付的单页 HTML（`article/article.html`）发布成一个链接，别人在手机或电脑上点开就能读。
**这是 Phase 8 Delivery 里的可选步骤**，只在用户想要一个链接发给别人时做；用户没要就不动。

> HTML 仍然是主交付物。链接只是让"发给别人看"少一步：不用传文件，对方也不用下载。
> **链接是公开的**：拿到链接的人都能打开。文章里有内部资料（PRD、复盘、客户或公司数据）时，
> 先提醒用户，建议加密码。

---

## 快速用法

用 [ShipStatic](https://shipstatic.com) 发布，不需要账号，也不需要注册。

```bash
# 工作区根目录
npm run html                                        # 先确保有 article/article.html
rm -rf share && mkdir share
cp article/article.html share/index.html            # 只放这一个文件
npx -y @shipstatic/ship@3 ./share --json
```

用户想要私密一点时，加 `--password <密码>`，并把密码告诉用户：

```bash
npx -y @shipstatic/ship@3 ./share --password <密码> --json
```

---

## 告诉用户

命令输出 JSON，读这几个字段：

- `url`：分享链接，手机和电脑都能打开。
- `expires`：链接失效的时间（Unix 时间戳，单位秒），换算成日期告诉用户。
- `claim`：用户自己打开这个链接并登录，文章就会一直保留。**这个链接只给用户本人**，
  不要写进文章，也不要发给别人。
- 设了密码时，`password` 为 `true`：对方要先输入密码才能看到文章。

改了文章再发布，会得到一个新链接；旧链接到期前仍然可以打开。告诉用户哪个是新的。

---

## 注意

- **只发布 `share/` 这个新文件夹**，里面只有 `index.html`。不要发布 `article/`、`dist/`
  或工作区目录：里面有源文件、`source/` 素材和审阅记录。
- 文章是自包含的（CSS、JS、图片都已内联），所以一个文件就够了，不需要别的资源。
- 输出里有 `url` 就是发布成功了，不用再查。每发布一次都会生成一个新链接，所以只发布一次。
- 用户没有要求时，不要主动发布。
