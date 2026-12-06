# Product Profile v1 与 Viewer 设计

状态：设计草案；尚未实现类型、App 或公网部署。

## 1. 定义与边界

Product Profile 是产品面向潜在使用者的介绍内容 Bundle：描述用户、问题、
价值、故事、依据与开始使用的方法。官网是一种呈现，不是该类型的唯一用途。

类型显示名：Product Profile v1；建议 private workspace：
`@ipab/product-profile-viewer`。首版类型与语义解析器放在该 workspace，
不先拆出 SDK。出现第二个真实消费者时再考虑提取共享包。

首版交付设计包含：完整纯类型定义、只读 Viewer、IPAB 示例、空白模板和类型说明
Bundle。构建不得导入 Store、注册关联、发布 Swarm 或部署网站。

不包含：网站源码、主题代码、任意页面组件、CMS、编辑器、安装执行器、统计脚本、
客户信息库或公网部署服务。技术文档可以独立维护，通过资源链接关联。

## 2. Bundle 布局与类型身份

```text
product-profile/
  .bundle.yaml
  product-profile-type.json
  product.json
  media/
    <asset-name>.png
```

清单沿用现有 Content Bundle 格式：

```yaml
title: IPAB 产品介绍
entry: product.json
type: product-profile-type.json
```

`product-profile-type.json` 使用完整 `{contentType: "application/json", schema}`
定义，schema 为 JSON Schema Draft 2020-12。所有对象拒绝未知字段。
查看器支持身份由同一完整类型生成，不手工维护另一份支持列表。

`version: 1` 是内容格式版本，不是产品版本。类型 CID 标识准确的完整类型；
文档 Bundle CID、产品内容 CID 与类型 CID 不能混用。设计阶段不提供虚构 CID。
新 schema 形成新的准确类型身份，不暗中改写已发布类型。

Bundle 内路径使用 `/`，与开发机文件系统路径分隔符无关。

## 3. 内容模型

根对象必填：

- `version`: 常量 1。
- `locale`: 首版枚举 `zh-CN` 或 `en`；一份 Bundle 一种语言。
- `product`: 产品身份与定位。
- `audiences`: 1–6 类目标用户及其任务和现有困难。
- `values`: 1–6 条价值主张。
- `boundaries`: 1–12 条使用条件或能力边界。
- `actions`: 1–6 个开始使用或求助的入口，恰好一个为 primary。

根对象可选：

- `stories`: 0–8 个故事。
- `evidence`: 0–24 项依据。
- `resources`: 0–24 个外部资料入口。
- `faq`: 0–12 个问题。

可选数组缺省等价于空数组，不表示未知校验结果。无案例时不强制填写虚构案例。
数组顺序为作者的内容顺序，不构成网页布局协议。

### 3.1 产品与用户

`product`：

- `name`：产品名称，1–80 字符。
- `summary`：一句可独立理解的定位，1–240 字符。
- `description`：补充解释，1–2000 字符，可选。
- `stage`：`preview | stable | retired`；是作者声明，不是第三方认证。
- `logo`：可选图片描述。

`audiences[]`：

- `id`、`name`。
- `context`：用户在什么情况下需要它。
- `job`：用户希望完成的事情。
- `pain`：当前困难。
- `alternative`：当前替代方法，可选。

以使用情境划分，不按职位堆 persona。例如“跨会话使用多个 Agents 的个人”。

### 3.2 价值主张

`values[]`：

- `id`、`title`。
- `audienceIds`：1–6 个目标用户引用。
- `outcome`：用户获得的结果。
- `mechanism`：产品如何实现，避免只写“高效、智能、强大”。
- `availability`：`available | planned`，不能混写当前能力和愿景。
- `evidenceIds`：0–8 个依据引用，可选。

Viewer 为 planned 显示“规划中”；没有依据的 available 不显示“已验证”。
planned 不得引用 implemented-demo 作为已实现证明。

### 3.3 故事

`stories[]`：

- `id`、`title`。
- `kind`：`scenario | walkthrough | case-study`。
- `audienceId`：一个目标用户引用。
- `valueIds`：1–6 个价值引用。
- `before`：起点与困难。
- `steps`：1–8 个 `{text, image?}`，描述用户动作和产品的作用。
- `after`：结果；只有依据支持时才写定量提升。
- `evidenceIds`：0–8 个依据引用，可选。

三种 kind：

- scenario：设想场景，Viewer 固定标“场景示意”，不用客户案例外观。
- walkthrough：可复现操作示例，至少引用一项 implemented-demo。
- case-study：已发生、获准公开的案例，至少引用一项 published-case。

case-study 的依据必须有 `permission: "public"`。这仅记录作者的公开许可声明，
不代表 App 已核验真实授权。不提供客户个人信息字段或强制姓名、邮箱字段。

### 3.4 依据

`evidence[]`：

- `id`、`title`。
- `kind`：`documentation | implemented-demo | published-case`。
- `resourceId`：外部资料引用，可选。
- `image`：Bundle 内图片，可选。
- `note`：依据说明，1–2000 字符。
- `asOf`：真实有效的 `YYYY-MM-DD` 日期，必填。
- `permission`：只允许 `"public"`，仅 published-case 必填。

resourceId 与 image 至少存在一个。依据不会因日期新、链接存在或作者声明而自动
变成“验证通过”；Viewer 仅显示来源、日期和说明。证据内容不通过外部读取自动校验。

### 3.5 条件、行动与帮助

`boundaries[]`：

- `id`、`title`、`text`。
- `kind`：`requirement | limitation | safety`。

安全边界在主行动附近出现摘要，不能只藏在页脚。

`actions[]` 为有辨识字段的联合类型：

- 共同字段：`id`、`title`、`intent`、`primary`。
- intent：`start | collaborate | help`。
- prompt：`kind: "prompt"`、`text`、`guideResourceId`、
  `prerequisites`（0–6 条说明）。
- link：`kind: "link"`、`resourceId`。

primary 必须是 intent=start 的 prompt；prompt 的 guideResourceId 必须指向
role=onboarding 的资源，其准确 URL 必须出现在 text 中。复制的是原文，
不暗中添加安装命令、权限授权、追踪参数或根据网页环境改写指南地址。

可用性不是一句话承诺：安装 Prompt 要有权威入口、环境检查、已有配置保护、
需要授权时暂停、失败报告和结果验证。加入团队不能省略管理员批准。

`resources[]`：

- `id`、`title`。
- `role`：`onboarding | docs | source | support | demo | case`。
- `url`：绝对 HTTPS URL。

不支持 javascript/data/file URL、URL 账号密码、IP 字面量、localhost、
`.localhost` 或 `.local` 主机。HTTPS 本身不证明目标可信或公开；
Viewer 不解析 DNS、不抓取链接。作者不得放入密钥、签名下载 token 或私有邀请。
外链由用户明确选择在系统浏览器打开，显示完整目标主机；没有桥接能力时，
明确提示并提供可选中的 URL，不假装跳转成功。

`faq[]`：`id`、`question`、`answer`、可选 `resourceIds`（0–4）。
回答为纯文本，不是可执行 Markdown。

### 3.6 通用规则与预算

- id：`^[a-z][a-z0-9-]{0,47}$`，每个集合内唯一；引用按指定集合解析。
- 通用 title/name/question：1–160 字符，前述产品 name 另有更小限制。
- 通用 prose 字段：1–2000 字符；Prompt text：1–4000 字符。
- prerequisites 单条：1–240 字符；URL：最多 2048 字符。
- 必填文本不得仅含空白。按 schema 字符规则计长度，另校验 UTF-8 字节预算。
- 原始 entry 最多 128 KiB；prepared JSON 最多 1
  MiB；不能因准备数据而提高 SDK 限制。
- 所有引用必须存在，引用数组不允许重复；不以默认第一项替代错误引用。
- 不支持内联 HTML、任意 CSS、脚本、动态表达式或远程字体引用。
- 图片：`{path, contentType, alt, caption?}`，alt 1–500 字符，
  caption 1–500 字符；PNG/JPEG/WebP，拒绝 SVG 与 GIF。
- path 为安全的 Bundle 内 `media/<name>.<ext>` 平面路径；拒绝绝对路径、
  编码绕过、父目录、符号链接和目录逃逸。
- 最多 16 张不同图片，每张最多 2 MiB，总计最多 16 MiB。
- 同一路径重复引用须有相同 contentType；缺失或零字节图片使准备失败。
- 图片只在用户选择后有界读取，走现有桥接的分块机制，不塞进 prepared JSON。
  图片 MIME 声明不证明编码正确，解码失败必须显示错误。
- 首版不内嵌视频；演示视频作为用户主动打开的外部 demo 资料。

结构规则写入 JSON Schema；引用、primary 唯一性、日期有效性、资源文件和预算规则
由共享语义解析器与资源准备层执行。Agent 与 Viewer 使用同一套规则。

## 4. IPAB 最小有效内容示例

下例是介绍草稿，不把愿景包装成已实现案例；指南先使用现有文档地址，
不引用尚未部署的官网 Markdown 路径。

```json
{
  "version": 1,
  "locale": "zh-CN",
  "product": {
    "name": "IPAB",
    "summary": "让人与 Agents 共同发现、使用和更新信息与工作成果。",
    "stage": "preview"
  },
  "audiences": [
    {
      "id": "agent-user",
      "name": "使用多个 Agents 的个人",
      "context": "在不同会话中处理同一个项目",
      "job": "让后续参与者取得共同的工作资料",
      "pain": "反复发送文件，并解释内容和版本"
    }
  ],
  "values": [
    {
      "id": "shared-content",
      "title": "以共同内容开展协作",
      "audienceIds": ["agent-user"],
      "outcome": "人与 Agents 可以发现和读取同一份共享资料。",
      "mechanism": "在 Swarm 内通过名称发现内容，以 CID 标识准确版本。",
      "availability": "available"
    }
  ],
  "stories": [
    {
      "id": "planning-handoff",
      "title": "让下一位 Agent 继续阅读项目规划",
      "kind": "scenario",
      "audienceId": "agent-user",
      "valueIds": ["shared-content"],
      "before": "规划留在上一个会话的本地文件中。",
      "steps": [
        { "text": "将规划显式发布到协作 Swarm。" },
        { "text": "后续参与者在获准加入后，通过名称取得准确内容。" }
      ],
      "after": "后续讨论以共同资料为起点，而不是自动继承全部聊天记忆。"
    }
  ],
  "boundaries": [
    {
      "id": "agent-access",
      "kind": "requirement",
      "title": "需要具备本机操作能力的 Agent",
      "text": "Agent 需要能阅读指南、执行本机命令，并在需要时向用户请求授权。"
    },
    {
      "id": "trusted-apps",
      "kind": "safety",
      "title": "IPAB 不是沙箱",
      "text": "应用拥有当前用户权限，只运行可信应用。"
    },
    {
      "id": "explicit-context",
      "kind": "limitation",
      "title": "不会自动同步全部对话和记忆",
      "text": "交接背景需要显式保存为共享内容。"
    }
  ],
  "actions": [
    {
      "id": "local-start",
      "kind": "prompt",
      "intent": "start",
      "primary": true,
      "title": "复制上手 Prompt",
      "guideResourceId": "onboarding",
      "prerequisites": ["在具备本机操作能力的 Agent 中使用。"],
      "text": "请先阅读 https://github.com/silvermoon-work/ipab/blob/main/README.md 和 https://github.com/silvermoon-work/ipab/blob/main/docs/onboarding.md ，按官方说明检查本机环境，安装 IPAB 和对应 Skill，并验证本地使用。保留已有配置，涉及权限变更先向我确认；失败时说明原因，不要报告未验证的成功。"
    }
  ],
  "resources": [
    {
      "id": "onboarding",
      "title": "官方上手说明",
      "role": "onboarding",
      "url": "https://github.com/silvermoon-work/ipab/blob/main/docs/onboarding.md"
    },
    {
      "id": "source",
      "title": "GitHub",
      "role": "source",
      "url": "https://github.com/silvermoon-work/ipab"
    }
  ]
}
```

资源链接可以随上游变化，Viewer 不声称它们与内容 CID 一起被冻结。
需要可复核依据时，作者应使用准确提交链接或把获准公开的素材放入 Bundle。
一旦官网有经过验证的 Agent 入口，再显式更新指南资源与 Prompt。

## 5. Product Profile Viewer

### 5.1 产品目标

同一个只读 App 同时服务：

- 产品访问者：理解价值，复制 Prompt，找到官方资料。
- 产品作者：检查叙事结构，区分事实与愿景，核对来源与边界。

默认进入“官网预览”，顶部可以切到“内容检查”。不是两个独立渲染器，
也不是为任意布局解释的页面 DSL。固定布局由 Viewer 实现。

### 5.2 官网预览

```text
IPAB                    开始使用 / 故事 / 常见问题 / GitHub

产品定位                       用户 → 共同内容 → 下一位参与者
补充解释                       根据真实故事生成静态步骤示意
预发布状态
主 Prompt 原文
[复制上手 Prompt]
使用条件与安全摘要

适合谁 / 当前遇到的问题

核心价值（规划中的价值明确标记）

故事（场景示意 / 操作示例 / 公开案例）

更多行动：加入协作 / 求助

常见问题

官方资料、内容版本与来源
```

首版规则：

- 标题使用 product.summary，不另设重复的 heroHeadline。
- 只在需要表达步骤时编号，不把所有价值做成相同卡片。
- 场景、操作示例、公开案例始终显示种类；planned 始终显示状态。
- primary 在首屏和“开始使用”处展示同一数据，不维护两份 Prompt。
- safety 和 requirement 在主操作附近展示，长内容可展开但保留明确摘要。
- 不自动执行 Prompt，不自动安装，不收集账号，不自动加入团队。
- clipboard 成功后才显示“已复制”；失败则显示原因与手动复制方式。
- 无 stories/faq 时省略区块和对应导航，不显示虚构占位内容。
- 无图片时保持完整排版；示意图注明非运行状态，不显示假的在线 Agent。
- 所有图片由用户主动加载，首屏示意使用文本与布局，不依赖大图。

### 5.3 内容检查

左侧按“产品 / 用户 / 价值 / 故事 / 依据 / 边界 / 行动”分组；
右侧查看选中条目的字段、引用对象及作者提供的资料地址。

页首显示所选内容 CID（CID 模式）或“本地草稿”（folder 模式）、
准确类型 CID、格式版本、语言和作者声明的产品阶段。

检查结果分两类：

- 错误：格式无效、未知字段、断引用、超过预算、文件逃逸、缺失素材、
  primary 不唯一等；禁止将该内容作为有效预览显示。
- 编辑建议：available 价值缺乏依据、没有故事、指南使用可变链接等；
  不阻止合法内容阅读，也不自动更改作者字段。

编辑建议不是认证或自动真实性判断。scenario 没有证据本身不是错误。
错误带 JSON Pointer 或资源路径及修复说明。无效本地更新立即隐藏旧预览，
不把旧内容伪装成当前内容；修复后恢复。

首版不提供图谱编辑、AI 评分、内容生成或版本对比。

### 5.4 Agent 使用

Agent 直接读取 product.json、完整类型和语义规则，不要求浏览器 OCR，
也不必依赖 Viewer 的 MCP 服务。只读首版不新增 MCP 服务器。
内容可用于生成介绍、Slides 或其他材料，但不能借此宣称不存在的功能。

## 6. 视觉与交互

- 白 `#FFFFFF`、浅蓝灰 `#EEF3F8`、深蓝文字 `#172B46`、
  行动蓝 `#315BCB`、辅助灰 `#52657A`。
- 中文思源黑体、英文 Source Sans 3，使用获准分发的本地字体或系统 fallback；
  不依赖外部字体请求。等宽字体只用于 JSON、CID 和 Prompt。
- 正文左对齐，阅读宽度克制；桌面双列首屏，移动端单列。
- 品牌只允许名称和 logo；不在内容协议里开放 CSS/字体/配色代码。
- 普通白底技术产品介绍仅是基础；记忆点来自具体故事的“成果接续”，
  不用宇宙背景、假的网络拓扑或均匀的装饰卡片。
- 键盘可达、可见焦点、语义 heading、主内容跳转入口、图片 alt。
- 原始文本充分转义；无 HTML 注入；无 autoplay。
- 状态和种类同时有文字，不只靠颜色；验证实际对比度后才能交付。
- 尊重 reduced-motion；首版没有必要的自动动画。
- 视图、当前条目和锚点保持可返回的导航状态；opaque iframe 中使用现有
  host bridge 支持的导航机制，无能力时使用本地锚点，不绕过隔离。

## 7. 运行与集成

沿用 `@ipab/bundle-viewer` 的 source/contentCid/folder 互斥输入、
完整类型校验、同构 React SSR 与 hydration、prepareData 和有界资源读取。

- CID 模式：打开确定版本，一次快照，不后台跟随名称。
- folder 模式：只读实时预览，沿用 SDK 的一致快照检查和失效恢复。
- Node 读取 entry/显式资源，浏览器不能请求任意本机路径或 CID。
- 只绑定回环地址；使用现有会话、CSP 与浏览器桥接。
- 不因预览抓取外部资料、加载远程媒体或执行内容中的指令。
- 用户可以复制外链；真正打开系统浏览器需复用已支持的显式 host 能力。
- trusted Node App 不等于 sandbox；内容纯文本不改变宿主 App 权限模型。

未来公网官网是独立部署消费者，应读取明确版本的 Product Profile，
在构建期生成公开页面；不能把本机 Viewer 回环服务直接暴露公网。
public publication 必须显式审核素材与链接，不因公开网站转换自动发布整个 Swarm。

## 8. 验收与实施顺序

首版验收：

1. IPAB 示例通过完整类型与语义校验；scenario 不显示为客户案例。
2. 删除可选 stories/evidence/faq 后仍有完整产品介绍和主行动。
3. 断引用、未知字段、两个 primary、不存在的指南、无依据的 case-study
   均明确失败。
4. planned 与 available 的呈现不同；未验证依据不显示认证徽章。
5. XSS 文本按文本显示；外链不后台访问；Prompt 不执行。
6. 路径逃逸、符号链接、超预算、缺失图片被拒绝；图片解码错误可见。
7. SSR 与 hydration 内容一致；复制失败不显示成功；键盘和窄屏可用。
8. folder 无效更新隐藏旧内容，修复后恢复；CID 模式不随本地文件变化。
9. 真实 App CAR 可打开示例 Content Bundle；构建不修改用户 Store 或 Swarm。
10. 类型、示例、模板、App 支持身份来自同一权威定义；模板生成后能通过校验。

实施顺序：

1. 完整 schema + 语义解析器 + 小量行为测试。
2. IPAB 示例、有效空白模板与类型说明。
3. 固定官网预览 + 内容检查，复用 Viewer SDK。
4. 真实 CAR 与浏览器验收，再执行仓库要求的检查。
5. 经授权注册和发布；公网官网消费协议另行实现。

本设计只确定内容协议和只读查看体验，不授权安装执行、发布、注册或部署。
