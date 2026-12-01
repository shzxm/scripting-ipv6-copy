import {
  AbortController,
  Button,
  Device,
  FlowLayout,
  HStack,
  Image,
  List,
  Navigation,
  NavigationStack,
  Picker,
  Script,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  VStack,
  fetch,
  useEffect,
  useMemo,
  useState,
} from "scripting"

type ProtocolType = "http" | "https"

interface IPv6Item {
  iface: string
  address: string
  cidr: string | null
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
  { name: "bridge100", label: "bridge100 · 热点" },
  { name: "en0", label: "en0 · Wi-Fi" },
  { name: "pdp_ip0", label: "pdp_ip0 · 蜂窝" },
]

const PRESET_PORTS = ["80", "443", "8080", "8443"]

function classifyIPv6(
  rawAddr: string
): Omit<IPv6Item, "iface" | "cidr"> | null {
  const address = rawAddr.split("%")[0].trim()
  if (!address || address === "::1" || !address.includes(":")) return null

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

function readDeviceIPv6(): {
  byInterface: Record<string, IPv6Item[]>
  error: string
} {
  try {
    const rawIfaces = Device.networkInterfaces()
    if (!rawIfaces || typeof rawIfaces !== "object") {
      return { byInterface: {}, error: "未能读取到设备网络接口信息" }
    }

    const byInterface: Record<string, IPv6Item[]> = {}

    for (const [iface, entries] of Object.entries(rawIfaces)) {
      if (!Array.isArray(entries)) continue
      const list: IPv6Item[] = []
      const seen = new Set<string>()

      for (const item of entries) {
        if (!item || item.isInternal || item.family !== "IPv6" || !item.address) {
          continue
        }
        const parsed = classifyIPv6(String(item.address))
        if (!parsed || seen.has(parsed.address)) continue

        seen.add(parsed.address)
        list.push({
          iface,
          cidr: item.cidr ?? null,
          ...parsed,
        })
      }

      if (list.length > 0) {
        list.sort((a, b) => scopePriority(a.scope) - scopePriority(b.scope))
        byInterface[iface] = list
      }
    }

    return { byInterface, error: "" }
  } catch (err) {
    return {
      byInterface: {},
      error: `读取网卡失败：${String(err)}`,
    }
  }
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
  const dismiss = Navigation.useDismiss()

  const [iface, setIface] = useState<string>(
    () => Storage.get<string>(KEYS.IFACE) ?? "bridge100"
  )
  const [protocol, setProtocol] = useState<ProtocolType>(() => {
    const saved = Storage.get<string>(KEYS.PROTOCOL)
    return saved === "https" ? "https" : "http"
  })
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
  const [lastCopied, setLastCopied] = useState<string>("")
  const [toastVisible, setToastVisible] = useState<boolean>(false)
  const [toastMessage, setToastMessage] = useState<string>("")
  const [fetchingPublic, setFetchingPublic] = useState<boolean>(false)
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

  const showToast = (msg: string) => {
    setToastMessage(msg)
    setToastVisible(true)
  }

  const refreshInterfaces = async () => {
    const res = readDeviceIPv6()
    setByInterface(res.byInterface)
    setLoadError(res.error)
  }

  useEffect(() => {
    void refreshInterfaces()
  }, [])

  const targetIface = iface.trim()
  const rawList = byInterface[targetIface] ?? []

  const matchedList = useMemo(() => {
    if (includeLinkLocal) return rawList
    return rawList.filter((item) => item.scope !== "link-local")
  }, [rawList, includeLinkLocal])

  const hiddenLinkLocalCount = useMemo(() => {
    if (includeLinkLocal) return 0
    return rawList.filter((item) => item.scope === "link-local").length
  }, [rawList, includeLinkLocal])

  const primaryItem = matchedList[0] ?? null
  const formattedUrl = primaryItem
    ? formatIPv6Url(primaryItem.address, protocol, port)
    : ""

  const detectedIfaceNames = useMemo(
    () => Object.keys(byInterface).sort(),
    [byInterface]
  )

  const copyText = async (text: string) => {
    if (!text) return
    await Pasteboard.setString(text)
    try {
      HapticFeedback.notificationSuccess()
    } catch {}
    const now = new Date().toLocaleTimeString()
    setLastCopied(`已复制 (${now})：${text}`)
    showToast(`已复制 ${text}`)
  }

  useEffect(() => {
    if (autoCopy && !autoCopiedOnce && formattedUrl) {
      setAutoCopiedOnce(true)
      void copyText(formattedUrl)
    }
  }, [autoCopy, autoCopiedOnce, formattedUrl])

  const fetchPublicIPv6AndCopy = async () => {
    setFetchingPublic(true)
    const controller = new AbortController()
    const timer = setTimeout(() => {
      try {
        controller.abort()
      } catch {}
    }, 8000)

    try {
      const resp = await fetch("https://6.ipw.cn", {
        method: "GET",
        signal: controller.signal,
      })
      const ip = (await resp.text()).trim()
      if (!ip.includes(":")) {
        showToast("未检测到公网 IPv6 出口")
        return
      }
      const url = formatIPv6Url(ip, protocol, port)
      await copyText(url)
    } catch {
      showToast("公网 IPv6 查询失败，请检查网络")
    } finally {
      clearTimeout(timer)
      setFetchingPublic(false)
    }
  }

  return (
    <NavigationStack>
      <List
        navigationTitle="IPv6 一键复制"
        navigationBarTitleDisplayMode="inline"
        refreshable={refreshInterfaces}
        toast={{
          isPresented: toastVisible,
          onChanged: setToastVisible,
          duration: 2,
          position: "bottom",
          message: toastMessage,
        }}
        toolbar={{
          cancellationAction: <Button title="关闭" action={dismiss} />,
          topBarTrailing: (
            <Button
              title="刷新"
              systemImage="arrow.clockwise"
              action={refreshInterfaces}
            />
          ),
          keyboard: (
            <HStack>
              <Spacer />
              <Button
                title="完成"
                action={() => {
                  try {
                    Keyboard.hide()
                  } catch {}
                }}
              />
            </HStack>
          ),
        }}
      >
        <Section
          header={
            <Text textCase={null}>
              当前结果 · {targetIface || "未设置接口"}
            </Text>
          }
          footer={lastCopied ? <Text>{lastCopied}</Text> : undefined}
        >
          {formattedUrl && primaryItem ? (
            <VStack alignment="leading" spacing={6}>
              <Text
                font="callout"
                fontDesign="monospaced"
                fontWeight="semibold"
              >
                {formattedUrl}
              </Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {primaryItem.scopeLabel} · 当前接口共 {matchedList.length} 个可用 IPv6
              </Text>
            </VStack>
          ) : (
            <VStack alignment="leading" spacing={6}>
              <Text foregroundStyle="secondaryLabel">
                {loadError
                  ? loadError
                  : hiddenLinkLocalCount > 0
                    ? `接口 "${targetIface}" 仅检测到 ${hiddenLinkLocalCount} 个 fe80 链路本地地址，开启下方「包含 fe80」即可显示。`
                    : `接口 "${targetIface}" 暂未获取到 IPv6 地址，可在下方切换接口或下拉刷新。`}
              </Text>
              {hiddenLinkLocalCount > 0 ? (
                <Button
                  title="显示 fe80 链路本地地址"
                  buttonStyle="bordered"
                  controlSize="small"
                  action={() => setIncludeLinkLocal(true)}
                />
              ) : null}
            </VStack>
          )}

          <Button
            action={() => void copyText(formattedUrl)}
            disabled={!formattedUrl}
          >
            <HStack spacing={8}>
              <Image
                systemName="doc.on.doc.fill"
                foregroundStyle={formattedUrl ? "systemBlue" : "secondaryLabel"}
              />
              <Text
                font="headline"
                foregroundStyle={formattedUrl ? "systemBlue" : "secondaryLabel"}
              >
                一键复制当前地址
              </Text>
              <Spacer />
              <Text font="caption" foregroundStyle="secondaryLabel">
                {protocol.toUpperCase()}
                {port.trim() ? `:${port.trim()}` : ""}
              </Text>
            </HStack>
          </Button>
        </Section>

        <Section header={<Text>输出格式与端口</Text>}>
          <Picker
            title="协议"
            value={protocol}
            onChanged={(val: string) => setProtocol(val as ProtocolType)}
            pickerStyle="segmented"
          >
            <Text tag="http">HTTP</Text>
            <Text tag="https">HTTPS</Text>
          </Picker>

          <TextField
            title="端口"
            prompt="留空则不带端口"
            value={port}
            onChanged={(val: string) =>
              setPort(val.replace(/[^\d]/g, "").slice(0, 5))
            }
            keyboardType="numberPad"
          />

          <FlowLayout spacing={8}>
            {PRESET_PORTS.map((p) => (
              <Button
                key={p}
                title={p}
                buttonStyle={port === p ? "borderedProminent" : "bordered"}
                buttonBorderShape="capsule"
                controlSize="small"
                action={() => setPort(p)}
              />
            ))}
            <Button
              title="无端口"
              buttonStyle={port === "" ? "borderedProminent" : "bordered"}
              buttonBorderShape="capsule"
              controlSize="small"
              action={() => setPort("")}
            />
          </FlowLayout>
        </Section>

        <Section
          header={<Text>网络接口</Text>}
          footer={
            <Text>
              个人热点网桥通常为 bridge100；手机开启热点时蜂窝公网 IPv6 通常在 pdp_ip0；连接 Wi-Fi 或他人热点时为 en0。
            </Text>
          }
        >
          <TextField
            title="接口名"
            prompt="如 bridge100 / en0 / pdp_ip0"
            value={iface}
            onChanged={setIface}
            autocorrectionDisabled
          />

          <VStack alignment="leading" spacing={8}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              常用接口
            </Text>
            <FlowLayout spacing={8}>
              {PRESET_INTERFACES.map((item) => (
                <Button
                  key={item.name}
                  title={item.label}
                  buttonStyle={
                    targetIface === item.name ? "borderedProminent" : "bordered"
                  }
                  buttonBorderShape="capsule"
                  controlSize="small"
                  action={() => setIface(item.name)}
                />
              ))}
            </FlowLayout>
          </VStack>

          {detectedIfaceNames.length > 0 ? (
            <VStack alignment="leading" spacing={8}>
              <Text font="caption" foregroundStyle="secondaryLabel">
                当前设备检测到带 IPv6 的接口（共 {detectedIfaceNames.length} 个）
              </Text>
              <FlowLayout spacing={8}>
                {detectedIfaceNames.map((name) => {
                  const count = byInterface[name]?.length ?? 0
                  return (
                    <Button
                      key={name}
                      title={`${name} (${count})`}
                      buttonStyle={
                        targetIface === name ? "borderedProminent" : "bordered"
                      }
                      buttonBorderShape="capsule"
                      controlSize="small"
                      action={() => setIface(name)}
                    />
                  )
                })}
              </FlowLayout>
            </VStack>
          ) : null}
        </Section>

        {matchedList.length > 0 ? (
          <Section
            header={
              <Text textCase={null}>
                {targetIface} 全部地址（点选复制）
              </Text>
            }
          >
            {matchedList.map((item) => {
              const url = formatIPv6Url(item.address, protocol, port)
              return (
                <Button key={item.address} action={() => void copyText(url)}>
                  <VStack alignment="leading" spacing={3}>
                    <Text font="footnote" fontDesign="monospaced">
                      {url}
                    </Text>
                    <Text font="caption" foregroundStyle="secondaryLabel">
                      {item.scopeLabel}
                      {item.cidr ? ` · ${item.cidr}` : ""}
                    </Text>
                  </VStack>
                </Button>
              )
            })}
          </Section>
        ) : null}

        <Section header={<Text>选项与备选</Text>}>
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
          <Button
            title={
              fetchingPublic
                ? "正在查询出口公网 IPv6…"
                : "查询出口公网 IPv6 并按当前格式复制"
            }
            systemImage="globe"
            disabled={fetchingPublic}
            action={() => void fetchPublicIPv6AndCopy()}
          />
        </Section>
      </List>
    </NavigationStack>
  )
}

async function run() {
  await Navigation.present(<IPv6CopyView />)
  Script.exit()
}

run()
