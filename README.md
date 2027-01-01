# TTS Proxy 2.0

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
