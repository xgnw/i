# 无成本图床（纯 GitHub Pages 版）

整套站点只有静态文件：网页由 **GitHub Pages** 托管，图片由浏览器直接提交进 **同一个仓库** 的
`images/` 目录。没有后端函数、没有数据库、没有第三方图床，成本为零。

> 这个版本是从 Cloudflare Pages 版改过来的。原来依赖 Functions + D1 的部分（上传转发、访问日志、
> 后台拦截、`/file/xxx` 跳转）在纯 GitHub Pages 上没有运行环境，已全部移除或改由浏览器直接调 GitHub API 完成。

---

## 一、改成了什么样

```
上传：页面 -> api.github.com（Contents API）-> 写入仓库 images/xxx.png
访问：https://<用户名>.github.io/<仓库名>/images/xxx.png   （GitHub Pages 直接返回文件）
```

页面提供三条链接：

| 链接 | 用途 |
| --- | --- |
| Pages 直链 | 正式外链，走 GitHub 自己的 CDN。**新图需要等 Pages 重新构建（通常 1~3 分钟）** |
| GitHub raw | 立即可用，适合刚上传就急着用；不受 Pages 构建影响 |
| jsDelivr | 境外访问较快，国内时通时不通，作为备用 |

---

## 二、部署（10 分钟）

### 1. 建仓库
新建一个仓库，例如 `img-host`。**必须是公开仓库** —— GitHub Pages 对私有仓库要付费。

### 2. 放文件
把本目录的全部文件推到仓库根目录（`main` 分支）：

```
index.html  manage.html  about.html  .nojekyll  favicon.ico
asset/      （css、font、image、js）
```

`.nojekyll` 很重要：它让 Pages 跳过 Jekyll 处理，保证 `asset/` 下的文件按原样发布。

命令行方式：

```bash
git init
git add .
git commit -m "init"
git remote add origin https://github.com/<你的用户名>/img-host.git
git push -u origin main
```

### 3. 开启 Pages
仓库 → Settings → Pages：

- Source：**Deploy from a branch**
- Branch：`main`，目录 **`/ (root)**
- 保存，等一两分钟

访问 `https://<你的用户名>.github.io/img-host/` 就能看到上传页。

### 4. 生成令牌
GitHub → Settings → Developer settings → **Personal access tokens → Fine-grained tokens**：

- Repository access：只勾 `img-host` 这一个仓库
- Permissions：`Contents` → **Read and write**
- 有效期按需

### 5. 页面里填一次
打开首页 → 右上角 **设置** → 填仓库所有者、仓库名、分支（`main`）、图片目录（`images`）、
粘贴令牌 → 点「测试连接」，看到"具备写入权限"就说明通了。

令牌存在你本机浏览器的 localStorage，不会发给任何人。换设备/换浏览器要重新填。

---

## 三、上传与管理

- **上传页**：支持多选、拖拽、粘贴截图；每个文件单独显示进度和失败原因。
- **管理页** `/manage.html`：直接列出仓库 `images/` 下的文件，点击链接框即复制；
  「删除」是**真实删除 GitHub 上的文件**，删完外链立刻失效。

文件名由 `原文件名-时间戳-随机串.扩展名` 生成，中文名会被过滤成 `img`，
这是为了避开 URL 里多字节文件名的兼容问题。单文件限制 5 MB（前端校验），
类型白名单：jpg/jpeg/png/gif/webp/bmp/avif/svg/mp4/mov/avi/webm。

---

## 四、必须知道的限制

1. **Pages 有构建延迟**。图片推进仓库后，Pages 上的地址要等重新构建才生效（1~3 分钟）；
   期间用 raw 链接可以立刻访问。这是纯静态托管绕不开的。
2. **仓库会越来越大**。GitHub 单仓库建议控制在 1 GB 内，单文件硬上限 100 MB（本版拦在 5 MB）。
   长期使用建议定期清理不用的图。
3. **令牌在浏览器里**。页面本身没有 XSS 漏洞（文件名为纯 ASCII、结果用模板文本插入），
   但仍建议：令牌只给这一个仓库、权限只给 Contents、设置有效期；不要在公共电脑上保存。
4. **私有仓库不能用 Pages**。免费账号只支持公开仓库发布 Pages。
5. **jsDelivr 可能不可用**。国内网络对它不稳定，正式外链请用 Pages 直链或 raw。

---

## 五、上传失败怎么排查

页面会把失败原因直接显示在文件行里：

| 提示 | 原因 |
| --- | --- |
| 请先填写仓库信息和令牌 | 设置没保存，或令牌为空 |
| 令牌无效或已过期（401） | PAT 过期/被撤销，重新生成 |
| 令牌没有该仓库的写入权限（403） | token 的仓库范围没勾上，或权限不是 Contents: Read and write |
| 仓库或分支不存在（404） | 仓库名写错，或分支不是 `main`（新建仓库首个提交前分支可能还不存在） |
| 触发 GitHub 接口频率限制（403） | 每小时 5000 次，等一会儿或减少一次性上传数量 |
| 不支持的文件类型 | 扩展名不在白名单 |
| 超过 5 MB | 先压缩再传 |

还可以打开 F12 → Network，看 `api.github.com` 那次请求的状态码和响应体。

---

## 六、目录结构

```
index.html            上传页（设置面板 + 上传队列 + 外链结果）
manage.html           管理页（列仓库文件、复制链接、删除）
about.html            说明页
.nojekyll             关闭 Jekyll，保证静态资源原样发布
asset/js/gh-api.js    GitHub API 封装（配置、文件名、链接、PUT/GET/DELETE、错误翻译）
asset/js/upload.js    上传页逻辑（fileinput 负责选择/预览，上传自己实现）
asset/js/manage.js    管理页逻辑
asset/css|font|image  原版样式与字体
```
