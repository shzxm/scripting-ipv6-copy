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
type IPv6Scope = "global" | "ula" | "link-local"

interface IPv6Item {
  iface: string
  address: string
  cidr: string | null
  scope: IPv6Scope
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
  { name: "pdp_ip1", label: "pdp_ip1 · 副卡" },
]

const PRESET_PORTS = ["80", "443", "8080", "8443", "5000", ""]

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

function scopePriority(scope: IPv6Scope): number {
  if (scope === "global") return 0
  if (scope === "ula") return 1
  return 2
}

function scopeColor(scope: IPv6Scope): string {
  if (scope === "global") return "#34C759"
  if (scope === "ula") return "#0A84FF"
  return "#FF9F0A"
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
        if (!item || item.isInternal || !item.address) continue
        const family = String(item.family ?? "").toUpperCase()
        if (family !== "IPV6" && family !== "6") continue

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

function nowClock(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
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
  const [statusMsg, setStatusMsg] = useState<string>("")
  const [toastVisible, setToastVisible] = useState<boolean>(false)
  const [toastMessage, setToastMessage] = useState<string>("")
  const [fetchingPublic, setFetchingPublic] = useState<boolean>(false)
  const [autoCopiedOnce, setAutoCopiedOnce] = useState<boolean>(false)

  useEffect(() => {
    const trimmed = iface.trim()
    if (trimmed) {
      Storage.set(KEYS.IFACE, trimmed)
    }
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

  const notifyToast = (msg: string) => {
    setToastMessage(msg)
    setToastVisible(true)
  }

  const refreshInterfaces = async (showFeedback = false) => {
    const res = readDeviceIPv6()
    setByInterface(res.byInterface)
    setLoadError(res.error)
    if (showFeedback) {
      try {
        HapticFeedback.lightImpact()
      } catch {}
      const count = Object.keys(res.byInterface).length
      const msg = res.error
        ? res.error
        : `已刷新网卡 (${nowClock()}) · 检测到 ${count} 个 IPv6 接口`
      setStatusMsg(msg)
      notifyToast(res.error ? "网卡刷新失败" : `已刷新 · ${count} 个 IPv6 接口`)
    }
  }

  useEffect(() => {
    void refreshInterfaces(false)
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
  const primaryIPv6 = primaryItem?.address ?? ""
  const formattedUrl = primaryIPv6
    ? formatIPv6Url(primaryIPv6, protocol, port)
    : ""

  const detectedIfaceNames = useMemo(() => {
    const order = ["bridge100", "en0", "pdp_ip0", "pdp_ip1"]
    return Object.keys(byInterface).sort((a, b) => {
      const ia = order.indexOf(a)
      const ib = order.indexOf(b)
      if (ia !== -1 || ib !== -1) {
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
      }
      return a.localeCompare(b)
    })
  }, [byInterface])

  const copyText = async (text: string) => {
    if (!text) return
    await Pasteboard.setString(text)
    try {
      HapticFeedback.notificationSuccess()
    } catch {}
    setStatusMsg(`已复制 (${nowClock()})：${text}`)
    notifyToast(`已复制 ${text}`)
  }

  useEffect(() => {
    if (autoCopy && !autoCopiedOnce && formattedUrl) {
      setAutoCopiedOnce(true)
      void copyText(formattedUrl)
    }
  }, [autoCopy, autoCopiedOnce, formattedUrl])

  const fetchPublicIPv6AndCopy = async () => {
    if (fetchingPublic) return
    setFetchingPublic(true)
    setStatusMsg("正在查询出口公网 IPv6…")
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
        headers: { "Cache-Control": "no-cache" },
      })
      const ip = (await resp.text()).trim()
      if (!resp.ok || !ip.includes(":")) {
        setStatusMsg("未检测到公网 IPv6 出口")
        notifyToast("未检测到公网 IPv6 出口")
        return
      }
      const url = formatIPv6Url(ip, protocol, port)
      await copyText(url)
    } catch {
      setStatusMsg("公网 IPv6 查询失败，请检查当前网络是否支持 IPv6")
      notifyToast("公网 IPv6 查询失败")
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
        refreshable={() => refreshInterfaces(true)}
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
              action={() => {
                void refreshInterfaces(true)
              }}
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
          footer={statusMsg ? <Text>{statusMsg}</Text> : undefined}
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
              <HStack spacing={6}>
                <Text
                  font="caption"
                  fontWeight="medium"
                  foregroundStyle={scopeColor(primaryItem.scope)}
                >
                  {primaryItem.scopeLabel}
                </Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  · 当前接口共 {matchedList.length} 个可用 IPv6
                </Text>
              </HStack>
            </VStack>
          ) : (
            <VStack alignment="leading" spacing={8}>
              <Text font="subheadline" foregroundStyle="secondaryLabel">
                {loadError
                  ? loadError
                  : hiddenLinkLocalCount > 0
                    ? `接口 "${targetIface}" 仅检测到 ${hiddenLinkLocalCount} 个 fe80 链路本地地址，开启「包含 fe80」即可显示。`
                    : `接口 "${targetIface}" 暂未获取到 IPv6 地址，可在下方切换接口或下拉刷新。`}
              </Text>
              {hiddenLinkLocalCount > 0 ? (
                <Button
                  title="显示 fe80 链路本地地址"
                  buttonStyle="bordered"
                  buttonBorderShape="capsule"
                  controlSize="small"
                  action={() => setIncludeLinkLocal(true)}
                />
              ) : null}
            </VStack>
          )}

          <Button
            action={() => {
              void copyText(formattedUrl)
            }}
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
                一键复制格式化地址
              </Text>
              <Spacer />
              <Text font="caption" foregroundStyle="secondaryLabel">
                {protocol.toUpperCase()}
                {port.trim() ? `:${port.trim()}` : ""}
              </Text>
            </HStack>
          </Button>

          {primaryIPv6 ? (
            <Button
              title="仅复制纯 IPv6 地址"
              systemImage="text.cursor"
              action={() => {
                void copyText(primaryIPv6)
              }}
            />
          ) : null}
        </Section>

        <Section header={<Text textCase={null}>输出格式与端口</Text>}>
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
            prompt="留空则不带端口（如 8080）"
            value={port}
            onChanged={(val: string) =>
              setPort(val.replace(/[^\d]/g, "").slice(0, 5))
            }
            keyboardType="numberPad"
          />

          <VStack alignment="leading" spacing={6}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              快捷端口
            </Text>
            <FlowLayout spacing={8}>
              {PRESET_PORTS.map((p) => {
                const isSelected = port.trim() === p
                return (
                  <Button
                    key={p || "none"}
                    title={p || "无端口"}
                    buttonStyle={isSelected ? "borderedProminent" : "bordered"}
                    buttonBorderShape="capsule"
                    controlSize="small"
                    action={() => {
                      setPort(p)
                      try {
                        HapticFeedback.selection()
                      } catch {}
                    }}
                  />
                )
              })}
            </FlowLayout>
          </VStack>
        </Section>

        <Section
          header={<Text textCase={null}>网络接口</Text>}
          footer={
            <Text>
              个人热点网桥通常为 bridge100；手机开启热点时蜂窝公网 IPv6 通常在 pdp_ip0；连接 Wi-Fi 或他人热点时为 en0。下拉列表可随时刷新。
            </Text>
          }
        >
          <TextField
            title="接口名"
            prompt="如 bridge100 / en0 / pdp_ip0"
            value={iface}
            onChanged={setIface}
            keyboardType="asciiCapable"
            autocorrectionDisabled
          />

          <VStack alignment="leading" spacing={6}>
            <Text font="caption" foregroundStyle="secondaryLabel">
              常用接口
            </Text>
            <FlowLayout spacing={8}>
              {PRESET_INTERFACES.map((item) => {
                const isSelected = targetIface === item.name
                return (
                  <Button
                    key={item.name}
                    title={item.label}
                    buttonStyle={isSelected ? "borderedProminent" : "bordered"}
                    buttonBorderShape="capsule"
                    controlSize="small"
                    action={() => {
                      setIface(item.name)
                      try {
                        HapticFeedback.selection()
                      } catch {}
                    }}
                  />
                )
              })}
            </FlowLayout>
          </VStack>

          {detectedIfaceNames.length > 0 ? (
            <VStack alignment="leading" spacing={6}>
              <Text font="caption" foregroundStyle="secondaryLabel">
                当前设备检测到带 IPv6 的接口（共 {detectedIfaceNames.length} 个）
              </Text>
              <FlowLayout spacing={8}>
                {detectedIfaceNames.map((name) => {
                  const count = byInterface[name]?.length ?? 0
                  const isSelected = targetIface === name
                  return (
                    <Button
                      key={name}
                      title={`${name} (${count})`}
                      buttonStyle={isSelected ? "borderedProminent" : "bordered"}
                      buttonBorderShape="capsule"
                      controlSize="small"
                      action={() => {
                        setIface(name)
                        try {
                          HapticFeedback.selection()
                        } catch {}
                      }}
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
                <Button
                  key={item.address}
                  action={() => {
                    void copyText(url)
                  }}
                >
                  <VStack alignment="leading" spacing={3}>
                    <Text font="footnote" fontDesign="monospaced">
                      {url}
                    </Text>
                    <HStack spacing={6}>
                      <Text
                        font="caption"
                        foregroundStyle={scopeColor(item.scope)}
                      >
                        {item.scopeLabel}
                      </Text>
                      {item.cidr ? (
                        <Text font="caption" foregroundStyle="secondaryLabel">
                          · {item.cidr}
                        </Text>
                      ) : null}
                    </HStack>
                  </VStack>
                </Button>
              )
            })}
          </Section>
        ) : null}

        <Section header={<Text textCase={null}>选项与备选</Text>}>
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
            action={() => {
              void fetchPublicIPv6AndCopy()
            }}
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
