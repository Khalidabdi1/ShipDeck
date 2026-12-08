import { randomUUID } from "node:crypto"
import type { AscClient, AscDevice } from "./credentials/asc"

export async function registerDevices({
  asc,
  devices,
}: {
  asc: Pick<AscClient, "listDevices" | "registerDevice">
  devices: { name: string; udid: string }[]
}): Promise<AscDevice[]> {
  const known = new Map((await asc.listDevices()).map((device) => [device.attributes.udid.toLowerCase(), device]))
  const registered: AscDevice[] = []
  for (const { name, udid } of devices) {
    const key = udid.toLowerCase()
    const device = known.get(key) ?? (await asc.registerDevice(name, udid, "IOS"))
    known.set(key, device)
    registered.push(device)
  }
  return registered
}

/** iOS posts the attributes to the Profile Service URL after the user installs the profile. */
export function udidQrPayload(url: string): string {
  const endpoint = new URL(url)
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
    throw new Error("The device registration URL must use HTTPS.")
  }
  const escaped = endpoint.href.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <dict>
    <key>URL</key>
    <string>${escaped}</string>
    <key>DeviceAttributes</key>
    <array><string>UDID</string><string>PRODUCT</string><string>VERSION</string></array>
  </dict>
  <key>PayloadType</key><string>Profile Service</string>
  <key>PayloadVersion</key><integer>1</integer>
  <key>PayloadIdentifier</key><string>dev.shipdeck.device-registration</string>
  <key>PayloadUUID</key><string>${randomUUID()}</string>
  <key>PayloadDisplayName</key><string>ShipDeck Device Registration</string>
</dict>
</plist>
`
}
