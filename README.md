# TTS Proxy 3.1

Node.js 22 或 24。Render 构建命令 npm install，启动 npm start，健康检查 GET /。本地 npm test 使用模拟上游，不调用付费接口。适用于 JSON 请求和音频响应，不支持文件上传。

已有客户端地址保持不变。支持 /text-to-speech/:voice_id 和 /v1/text-to-speech/:voice_id。客户端必须提供 xi-api-key。代理不保存密钥，不要把密钥写入仓库。只使用可信的 HTTPS 部署。

## Render 可选环境变量

| 名称 | 默认 | 作用 |
| --- | --- | --- |
| TTS_MODEL | eleven_v4 | 仅在客户端未指定模型时使用 |
| TTS_STABILITY | 0.4 | v4 默认稳定性，0 到 1 |
| TTS_VOICE_STABILITY | {} | 按音色设置稳定性，例如 {"VOICE_ID_A":0.35,"VOICE_ID_B":0.45}，替换为实际 ID。仅对支持该值的模型配置 |
| TTS_TIMEOUT_MS | 120000 | 上游请求及音频传输总时限，1 到 600000 毫秒 |
| TTS_CONTEXT_SECONDS | 0 | 0 关闭自动续接，最长 3600 秒 |
| PROXY_TOKEN | 未设置 | 仅在客户端支持额外发送 X-Proxy-Token 时启用，否则会返回 401 |

稳定性优先级为客户端、音色、模型默认值。v4 默认 similarity_boost 为 0.8，清除 speed 和 style。其他模型保留原设置。文本和声音标签不改写。

自动续接要求客户端为每个会话提供独立的 X-TTS-Session 请求头（最多 128 字符）。若多人共用密钥，使用每个会话独立的随机值。没有此请求头时不会自动补上下文。显式 previous_text 或 previous_request_ids 优先。仅在上游成功且响应流正常结束后保留最近文本末尾 2000 个 UTF-16 单元，按密钥、会话、音色和模型区分。过期即停用，每 30 秒清理。单进程最多 128 条，重启即清空，多实例间不共享。并行请求不会等待前一段，连续朗读请串行发送。

上线前确认 Render 的部署分支和 Node 版本。先用短句测试，出现问题可回退到之前的部署。

## 3.1 可选语音导演（默认关闭）

复用原 Render 服务，分支 feature/tts-proxy-v3。保留旧设置，启动命令不变。首页 version 应为 3.1.0。先用测试音色，切回 feature/tts-proxy-v2 前移除导演相关密钥。敏感值仅填 Render 环境变量，勿放入 Git、聊天、截图。

| 环境变量 | 设置 |
| --- | --- |
| DIRECTOR_ENABLED | true 开启，false 直通 |
| DIRECTOR_API_KEY | 硅基流动专用密钥，建议限制预算 |
| DIRECTOR_CLIENT_KEY | 与客户端 xi-api-key 相同的 ElevenLabs 密钥，用于限制谁能调用付费导演。仅本地比对，不发给硅基流动。已配置并校验 PROXY_TOKEN 时可省略 |
| DIRECTOR_VOICES | 例如 {"VOICE_ID_A":"restrained","VOICE_ID_B":"bright"}，只列允许处理的音色。第三种风格 neutral |
| DIRECTOR_MODEL | 默认 Qwen/Qwen3-30B-A3B-Instruct-2507 |
| DIRECTOR_INTENSITY | low、natural（默认）、rich，控制提示偏好，low 同时缩减预算 |
| DIRECTOR_TIMEOUT_MS | 默认 4500，范围 1–15000 |
| DIRECTOR_KISS | 默认 false，true 允许紧接明确亲吻动作时新增 kiss，不影响手写标签 |
| DIRECTOR_LOG_STATUS | true 时打印处理结果，不记录原文或密钥，排查后可关闭 |

仅对所选音色的 eleven_v3、eleven_v4、eleven_v4_turbo 新合成启用。客户端发来的当前文本（包括动作和可能的私人信息）将作为分句发送给硅基流动，可能收费。每次请求最多调用一次，不发送历史或音色 ID。无跨请求情绪记忆。若不愿外发，请关闭。默认已有方括号标签、超 4000 个 UTF-16 单元、超 120 分句、部分代码和链接等直接跳过。代理不会按模型输出改写台词，仅在成功时去除可识别的短括号动作，在已有分句边界添加白名单提示。未知动作可能被读出。停顿沿用原文，不自动补长停顿。标签计数按原文长度设上限，30/100/250 字以内分别为 1/2/3，更长最多 8。

X-TTS-Director 或日志：off 关闭，unauthorized 导演凭据未配置或不匹配，bypass 跳过，unchanged 有效返回但未修改，applied 修改成功（含仅去动作），timeout 超时，upstream 服务商非成功响应，fallback 异常或格式错误。失败仍将原文交给合成接口。未识别音色仍可正常朗读。自动识别语气依赖模型，不能保证实际音高、重音或笑声。

## 3.1 表演规则

cues.json 存放分组候选词，performance.js 处理动作和场景限制，director.js 只接收序号、语气档和提示。原文不由模型重写。笑意、忍笑、笑出声按语境区分，认真对白尽量留白。未识别的括号文字保留。自动处理仅适用于带对白的文本，不单独合成音效。音效是合成提示，可能被忽略或念出。请先短句试听。

下列开关独立，默认均关闭。启用时设为 true。手写的方括号标签不受这些开关限制。

- DIRECTOR_MIXED：默认整篇含手写标签则直接放行。开启后锁住含方括号的整行，仅将其他行发给导演，每个未标注行独立计算提示上限。一个请求最多调用一次模型。
- DIRECTOR_KISS：普通亲吻
- DIRECTOR_INTIMATE：组合亲吻等特殊拟声
- DIRECTOR_BREATH：喘息与特殊呼吸
- DIRECTOR_IMPACT：打击类声音
- DIRECTOR_WET：水声
- DIRECTOR_EFFECTS：环境音
- DIRECTOR_ROLE：角色与口音
- DIRECTOR_EXPERIMENTAL：组合语气

特殊类别仅当检测到相应的明确括号动作时允许落地。普通声音提示随语境选择。候选不保证每条都自动出现。自行编写的标签可原样传递。日志与响应头仅含状态，不回传处理稿。上游合成服务仍会收到处理后的文本。

## 可选单人朗读和排查（默认关闭）

- TTS_SINGLE_SPEAKER=true 将问号后独立换行的续句接到同一行，保留问号。跳过带手写标签、常见角色标记或引用开头的行。独立于导演开关。只能减少类似对话的断行，不能锁定合成声线。
- DIRECTOR_DIAGNOSTICS=true 在合成前输出 tts-diagnostic。stability 是即将发送的值，null 表示无有效数值。questionNextLines 是问句后续行的行号（合并前，含空行），joined 为合并数。cues 仅列实际新增的词典提示，clause 从 1 开始，按导演可处理的分句编号，不含锁定行，after 表示句尾。非录音时间戳。仅处理不超过 4000 个 UTF-16 单元的文本。
- 日志不输出原文、手写提示、密钥或音色 ID，但新增提示可透露情境，仅临时开启。排查完成设为 false。无需新增 API 请求。

## 动态候选与耗时排查

默认精简导演请求。保留所有对白分句，日常声音提示常驻，按文本线索扩展候选。特殊分类仍受原开关限制。筛选只影响发给模型的建议词表，原有校验、本地动作规则及手写提示保护不变。设 DIRECTOR_DYNAMIC=false 可恢复完整提示词及原候选策略。

开启 DIRECTOR_DIAGNOSTICS 后，调用导演时会记录 candidates（候选数）、promptBytes（两条提示内容的 UTF-8 字节数，并非计费 token）、timeoutMs（配置时限）、headersMs（收到响应头时的耗时，未收到则省略）、waitMs（导演请求至处理结束的耗时，均以毫秒计）。本地直通不含这些字段。耗时不包含 ElevenLabs 合成。一次请求仍至多调用一次导演。

## 转折与筛选诊断

核心候选包含调侃、好奇、放轻、忍笑等常见表达。逐段判断转折，平淡内容仍可不加提示。开启原有 DIRECTOR_DIAGNOSTICS 后，成功解析的请求增列三个计数。

- proposed 为模型返回的候选条数，0 表示返回空计划。
- accepted 为最终采用的模型建议数，不含本地动作映射。
- filtered 是未采用的数量，包括重复、格式问题、预算、受保护台词或被本地动作替代。

仅在成功解析时一起比较三个数。日志不包含模型返回原文。已有 cues 仍记录实际应用的提示。
