import type { BuildState, Deck, Device } from "../../core/model"
import { type Column, Pane, Platform, Status, Table } from "../components"

function deviceStatus(device: Device): { state: BuildState; label: string } {
  if (device.connection === "booted") return { state: "running", label: "booted" }
  if (device.connection) return { state: "ok", label: device.connection }
  if (device.registered && device.inProfileKnown !== false && !device.inProfile)
    return { state: "failed", label: "not in profile" }
  return { state: "queued", label: "offline" }
}

function installed(device: Device): string {
  if (device.installedBuild) return device.installedBuild
  if (!device.connection && device.registered && device.inProfileKnown !== false)
    return device.inProfile ? "in profile" : "needs resign"
  return "—"
}

function groupOrder(device: Device): number {
  if (device.connection) return 0
  return device.registered ? 1 : 2
}

/** Doop frame 07 · Devices. */
export function DevicesScreen({
  devices,
  inventory,
  selected,
  width,
}: {
  devices: Device[]
  inventory?: Deck["deviceInventory"]
  selected: number
  width: number
}) {
  const registered = inventory?.registered ?? devices.filter((device) => device.registered).length
  const limit = inventory?.limit
  const adHocGroup = `REGISTERED FOR AD-HOC (${registered}${limit === undefined ? "" : ` OF ${limit}`})`
  const columns: Column<Device>[] = [
    { header: "", width: 5, text: (d) => d.os, render: (d) => <Platform os={d.os} /> },
    {
      header: "Name",
      width: 32,
      text: (d) => [d.name, d.connection ? d.osVersion : d.udid].filter(Boolean).join(" · "),
    },
    {
      header: "Connection",
      width: 16,
      text: (d) => `x ${deviceStatus(d).label}`,
      render: (d) => <Status {...deviceStatus(d)} />,
    },
    { header: "Installed", align: "right", text: installed },
  ]

  return (
    <Pane title={`Devices (${inventory?.total ?? devices.length})`} focused>
      <Table
        columns={columns}
        rows={devices.toSorted((a, b) => groupOrder(a) - groupOrder(b))}
        selected={selected}
        width={width}
        nameColumn={1}
        gap={2}
        groupBy={(device) => {
          if (device.connection) return "CONNECTED NOW"
          return device.registered ? adHocGroup : "OFFLINE"
        }}
      />
    </Pane>
  )
}

export const devicesHints = [
  ["↑↓", "Move"],
  ["i", "Install build"],
  ["a", "Add device (QR)"],
  ["l", "Launch"],
  ["x", "Remove"],
  ["tab", "Switch"],
  ["shift+/", "Keys"],
] as const
