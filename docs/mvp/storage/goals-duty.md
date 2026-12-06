# storage 模块 · goals-duty

> 模块路径: `src/lib/storage/`
> 文档顺序: ① goals-duty(本文) → ④ dfd-interface

---

## 1. Design Goals（设计目标）

1. **把厂商临时 URL 转化为本地可持久访问的图片资产**
   - 输入是有时效性的 HTTPS URL，输出是本地文件系统上的稳定路径。
   - 衡量标准: 厂商 URL 过期后，通过 storage 存储的文件仍可访问。

2. **让存储后端可替换，MVP 不感知差异**
   - v1 用本地文件系统，v2 可切 R2/S3，上层（job-engine）调用签名不变。
   - 衡量标准: 切换 STORAGE_PROVIDER 环境变量后，job-engine 代码零改动。

---

## 2. Duties（职责）

1. **下载并存储**: 从远程 URL 下载图片内容，写入存储后端，返回 storagePath。
2. **读取**: 根据 storagePath 提供文件内容（供 API 层返回图片二进制）。
3. **路径生成**: 按约定规则生成唯一存储路径（如 `{year}/{month}/{uuid}.png`）。
4. **保存上传原图**。按 25 MiB 限额流式写入，校验 PNG、JPEG、WebP 的完整性并报告 EXIF 摆正后的宽高，供 library 写入项目。空请求体返回 400，超限返回 413，格式不支持、流截断或解码失败返回 415。
5. **执行生命周期清理**。孤儿判定覆盖 images、videos 和 uploads。已使用的上传按关联生成的年龄和状态清理，未使用的上传保留 24 小时。

---

## 3. Non-Duties（非职责）

1. **不调用厂商 API**: 只下载 URL，不关心 URL 来源。
2. **业务元数据入库**。生成结果由 job-engine 入库，上传图由 library 入库。
3. **保存用户原图**。上传时解码校验，派发时的摆正、缩放和转码由 media-input 负责。
4. **不处理 HTTP 路由**: 图片的 HTTP 响应由 API 层调用 storage.getReadStream() 后返回。

---

## 自检（提交前）

- **一句话存在意义**: storage 把临时 URL 变成持久文件，屏蔽存储后端差异。
- **不该做什么**: 不调厂商 API、不存业务元数据、不做图片处理、不处理 HTTP；清理只依据 DB 引用与配置，不改变收藏语义。
