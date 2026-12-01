import {
  Button,
  HStack,
  HapticFeedback,
  List,
  Navigation,
  NavigationStack,
  Pasteboard,
  Picker,
  Script,
  Section,
  Spacer,
  Storage,
  Text,
  TextField,
  Toggle,
  VStack,
  useEffect,
  useMemo,
  useState,
} from "scripting"

type ProtocolType = "http" | "https"

interface IPv6Item {
  iface: string
  address: string
  scope: "global" | "ula" | "link-local"
  scopeLabel: string
}

const KEYS = {
  IFACE: "ipv6_copy_interface",
  PROTOCOL: "ipv6_copy_protocol",
  PORT: "ipv6_copy_port",
  INCLUDE_LINK_LOCAL: "ipv6_copy_include_ll",
  AUTO_COPY: "ipv6_copy_auto_copy",
}

const PRESET_INTERFACES = [
  { name: "bridge100", desc: "个人热点" },
  { name: "en0", desc: "Wi-Fi" },
  { name: "pdp_ip0", desc: "蜂窝数据" },
]

const PRESET_PORTS = ["80", "443", "8080", "8443"]

function classifyIPv6(rawAddr: string): Omit<IPv6Item, "iface"> | null {
  const address = rawAddr.split("%")[0].trim()
  if (!address || address === "::1") return null

  const lower = address.toLowerCase()
  if (lower.startsWith("fe80:")) {
    return { address, scope: "link-local", scopeLabel: "链路本地" }
  }
  if (lower.startsWith("fc") || lower.startsWith("fd")) {
    return { address, scope: "ula", scopeLabel: "内网 ULA" }
  }
  return { address, scope: "global", scopeLabel: "公网 GUA" }
}

function scopePriority(scope: IPv6Item["scope"]): number {
  if (scope === "global") return 0
  if (scope === "ula") return 1
  return 2
}

async function loadNetworkIPv6(): Promise<{
  byInterface: Record<string, IPv6Item[]>
  error?: string
}> {
  let rawIfaces: Record<string, any[]> | null = null

  try {
    // @ts-ignore Scripting 3.2+ Node.js 兼容模块
    const osMod = await import("node:os")
    const fn = osMod?.networkInterfaces ?? osMod?.default?.networkInterfaces
    if (typeof fn === "function") {
      rawIfaces = fn()
    }
  } catch {
    try {
      // @ts-ignore 兼容非 node: 前缀导入
      const osMod = await import("os")
      const fn = osMod?.networkInterfaces ?? osMod?.default?.networkInterfaces
      if (typeof fn === "function") {
        rawIfaces = fn()
      }
    } catch {
      rawIfaces = null
    }
  }

  if (!rawIfaces) {
    return {
      byInterface: {},
      error: "当前 Scripting 版本未能调用 os.networkInterfaces()，请升级至 3.2+ 或使用下方「获取公网 IPv6」备选。",
    }
  }

  const byInterface: Record<string, IPv6Item[]> = {}

  for (const [iface, entries] of Object.entries(rawIfaces)) {
    if (!Array.isArray(entries)) continue
    const list: IPv6Item[] = []
    const seen = new Set<string>()

    for (const item of entries) {
      const isV6 = item?.family === "IPv6" || item?.family === 6
      if (!isV6 || item?.internal || !item?.address) continue

      const parsed = classifyIPv6(String(item.address))
      if (!parsed || seen.has(parsed.address)) continue

      seen.add(parsed.address)
      list.push({ iface, ...parsed })
    }

    if (list.length > 0) {
      list.sort((a, b) => scopePriority(a.scope) - scopePriority(b.scope))
      byInterface[iface] = list
    }
  }

  return { byInterface }
}

function formatIPv6Url(
  ipv6: string,
  protocol: ProtocolType,
  port: string
): string {
  const cleanPort = port.trim()
  return cleanPort
    ? `${protocol}://[${ipv6}]:${cleanPort}`
    : `${protocol}://[${ipv6}]`
}

function IPv6CopyView() {
  const [iface, setIface] = useState<string>(
    () => Storage.get<string>(KEYS.IFACE) ?? "bridge100"
  )
  const [protocol, setProtocol] = useState<ProtocolType>(
    () => (Storage.get<string>(KEYS.PROTOCOL) as ProtocolType) || "http"
  )
  const [port, setPort] = useState<string>(
    () => Storage.get<string>(KEYS.PORT) ?? "8080"
  )
  const [includeLinkLocal, setIncludeLinkLocal] = useState<boolean>(
    () => Storage.get<boolean>(KEYS.INCLUDE_LINK_LOCAL) ?? false
  )
  const [autoCopy, setAutoCopy] = useState<boolean>(
    () => Storage.get<boolean>(KEYS.AUTO_COPY) ?? false
  )

  const [byInterface, setByInterface] = useState<Record<string, IPv6Item[]>>({})
  const [loadError, setLoadError] = useState<string>("")
  const [statusMsg, setStatusMsg] = useState<string>("")
  const [autoCopiedOnce, setAutoCopiedOnce] = useState<boolean>(false)

  useEffect(() => {
    Storage.set(KEYS.IFACE, iface.trim() || "bridge100")
  }, [iface])

  useEffect(() => {
    Storage.set(KEYS.PROTOCOL, protocol)
  }, [protocol])

  useEffect(() => {
    Storage.set(KEYS.PORT, port)
  }, [port])

  useEffect(() => {
    Storage.set(KEYS.INCLUDE_LINK_LOCAL, includeLinkLocal)
  }, [includeLinkLocal])

  useEffect(() => {
    Storage.set(KEYS.AUTO_COPY, autoCopy)
  }, [autoCopy])

  const refreshInterfaces = async () => {
    const res = await loadNetworkIPv6()
    setByInterface(res.byInterface)
    setLoadError(res.error ?? "")
  }

  useEffect(() => {
    refreshInterfaces()
  }, [])

  const targetIface = iface.trim()

  const matchedList = useMemo(() => {
    const raw = byInterface[targetIface] ?? []
    if (includeLinkLocal) return raw
    return raw.filter((item) => item.scope !== "link-local")
  }, [byInterface, targetIface, includeLinkLocal])

  const primaryIPv6 = matchedList[0]?.address ?? ""
  const formattedUrl = primaryIPv6
    ? formatIPv6Url(primaryIPv6, protocol, port)
    : ""

  const detectedIfaceNames = useMemo(
    () => Object.keys(byInterface).sort(),
    [byInterface]
  )

  const copyText = async (text: string) => {
    if (!text) return
    await Pasteboard.setString(text)
    try {
      HapticFeedback.mediumImpact()
    } catch {}
    const now = new Date().toLocaleTimeString()
    setStatusMsg(`已复制 (${now})：${text}`)
  }

  useEffect(() => {
    if (autoCopy && !autoCopiedOnce && formattedUrl) {
      setAutoCopiedOnce(true)
      copyText(formattedUrl)
    }
  }, [autoCopy, autoCopiedOnce, formattedUrl])

  const fetchPublicIPv6AndCopy = async () => {
    setStatusMsg("正在查询出口公网 IPv6...")
    try {
      const resp = await fetch("https://6.ipw.cn")
      const ip = (await resp.text()).trim()
      if (!ip.includes(":")) {
        setStatusMsg("未检测到公网 IPv6 出口")
        return
      }
      const url = formatIPv6Url(ip, protocol, port)
      await copyText(url)
    } catch {
      setStatusMsg("公网 IPv6 查询失败，请检查当前网络是否支持 IPv6")
    }
  }

  return (
    <NavigationStack>
      <List navigationTitle="IPv6 一键复制">
        <Section
          header={<Text>当前结果 ({targetIface || "未设置接口"})</Text>}
          footer={statusMsg ? <Text>{statusMsg}</Text> : undefined}
        >
          {formattedUrl ? (
            <VStack alignment="leading" spacing={6}>
              <Text font="headline">{formattedUrl}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                类型：{matchedList[0].scopeLabel} · 共检测到 {matchedList.length} 个可用地址
              </Text>
            </VStack>
          ) : (
            <Text foregroundStyle="secondaryLabel">
              {loadError ||
                `接口 "${targetIface}" 暂未获取到 IPv6 地址（可检查热点是否开启，或在下方切换接口）`}
            </Text>
          )}

          <Button
            action={() => copyText(formattedUrl)}
            disabled={!formattedUrl}
          >
            <HStack>
              <Text font="headline">一键复制当前格式地址</Text>
              <Spacer />
              <Text font="caption" foregroundStyle="secondaryLabel">
                {protocol.toUpperCase()}
              </Text>
            </HStack>
          </Button>

          <Button title="刷新网卡信息" action={refreshInterfaces} />
        </Section>

        <Section header={<Text>输出格式与端口</Text>}>
          <Picker
            title="协议格式"
            value={protocol}
            onChanged={(val: string) => setProtocol(val as ProtocolType)}
            pickerStyle="segmented"
          >
            <Text tag="http">http://[IPv6]:端口</Text>
            <Text tag="https">https://[IPv6]:端口</Text>
          </Picker>

          <TextField
            title="自定义端口（留空则不带端口）"
            value={port}
            onChanged={(val: string) => setPort(val.replace(/[^\d]/g, ""))}
            keyboardType="numberPad"
          />

          <HStack spacing={8}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              常用端口:
            </Text>
            {PRESET_PORTS.map((p) => (
              <Button
                key={p}
                title={p}
                buttonStyle="bordered"
                action={() => setPort(p)}
              />
            ))}
          </HStack>
        </Section>

        <Section
          header={<Text>网络接口设置</Text>}
          footer={
            <Text>
              iOS 个人热点网桥一般为 bridge100；手机开启热点时公网 IPv6 通常在蜂窝接口 pdp_ip0；连接他人热点时为 en0。
            </Text>
          }
        >
          <TextField
            title="自定义接口名（如 bridge100 / en0 / pdp_ip0）"
            value={iface}
            onChanged={setIface}
          />

          <HStack spacing={8}>
            {PRESET_INTERFACES.map((item) => (
              <Button
                key={item.name}
                title={`${item.name}`}
                buttonStyle="bordered"
                action={() => setIface(item.name)}
              />
            ))}
          </HStack>

          {detectedIfaceNames.length > 0 && (
            <VStack alignment="leading" spacing={6}>
              <Text font="caption" foregroundStyle="secondaryLabel">
                当前设备检测到带 IPv6 的接口（点击切换）：
              </Text>
              <HStack spacing={8}>
                {detectedIfaceNames.map((name) => (
                  <Button
                    key={name}
                    title={name === targetIface ? `${name} ✓` : name}
                    buttonStyle="bordered"
                    action={() => setIface(name)}
                  />
                ))}
              </HStack>
            </VStack>
          )}

          <Toggle
            title="包含 fe80 链路本地地址"
            value={includeLinkLocal}
            onChanged={setIncludeLinkLocal}
          />

          <Toggle
            title="启动脚本时自动复制"
            value={autoCopy}
            onChanged={setAutoCopy}
          />
        </Section>

        {matchedList.length > 1 && (
          <Section header={<Text>{targetIface} 全部 IPv6（点击单条复制）</Text>}>
            {matchedList.map((item) => {
              const url = formatIPv6Url(item.address, protocol, port)
              return (
                <Button key={item.address} action={() => copyText(url)}>
                  <VStack alignment="leading" spacing={2}>
                    <Text font="subheadline">{url}</Text>
                    <Text font="caption" foregroundStyle="secondaryLabel">
                      {item.scopeLabel}
                    </Text>
                  </VStack>
                </Button>
              )
            })}
          </Section>
        )}

        <Section header={<Text>备选方式</Text>}>
          <Button
            title="获取出口公网 IPv6 并按当前格式复制"
            action={fetchPublicIPv6AndCopy}
          />
        </Section>
      </List>
    </NavigationStack>
  )
}

async function run() {
  await Navigation.present({
    element: <IPv6CopyView />,
  })
  Script.exit()
}

run()
