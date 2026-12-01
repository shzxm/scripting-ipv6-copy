# IPv6 一键复制（Scripting 脚本）

一键获取并复制当前热点 / 自定义网络接口的本机 IPv6 地址，支持界面切换 `http://[IPv6]:端口` 与 `https://[IPv6]:端口`。

## 一键导入

[![一键导入到 Scripting](https://img.shields.io/badge/Scripting-一键导入脚本-0A84FF?style=for-the-badge&logo=apple&logoColor=white)](https://shzxm.github.io/scripting-ipv6-copy/)
[![下载 .scripting 包](https://img.shields.io/badge/下载-.scripting_离线包-24292F?style=for-the-badge)](https://raw.githubusercontent.com/shzxm/scripting-ipv6-copy/main/dist/IPv6Copy.scripting)

> 请在 iPhone 的 **Safari** 中点击上方「一键导入脚本」按钮，即可唤起 Scripting 自动导入。

## 功能特性

- **多接口支持**：自动读取本机网卡 IPv6（预设热点 `bridge100`、Wi-Fi `en0`、蜂窝 `pdp_ip0`，支持自由输入自定义接口名并列出当前设备检测到的接口）
- **格式与端口切换**：界面直接切换 `http://[IPv6]:端口` 与 `https://[IPv6]:端口`，支持自定义端口与常用端口快捷按钮
- **配置持久化**：自动保存上次选择的接口名、协议、端口及开关偏好
- **真·一键复制**：可选开启「启动脚本时自动复制」，搭配快捷指令或控制中心即开即复制
- **公网备选**：内置出口公网 IPv6 查询备选按钮
