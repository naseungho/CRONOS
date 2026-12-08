// Live CPU / RAM / SSD / network usage of this PC for the stats panel (main process, stdlib + netstat)
import os from 'node:os'
import { statfs } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const DRIVE = `${process.env.SystemDrive ?? 'C:'}/`

// CPU % = share of non-idle time across all cores since the previous sample
const cpuTimes = () => os.cpus().reduce((a, { times: t }) => {
  a.idle += t.idle
  a.total += t.user + t.nice + t.sys + t.idle + t.irq
  return a
}, { idle: 0, total: 0 })

// `netstat -e` prints total bytes received/sent; the first line with two numbers is the byte counts
// (the label is localized — "바이트" on Korean Windows — so match the shape, not the word)
async function netBytes() {
  const { stdout } = await run('netstat', ['-e'], { windowsHide: true })
  const m = stdout.split(/\r?\n/).map((l) => l.match(/^\S+\s+(\d+)\s+(\d+)\s*$/)).find(Boolean)
  return m && { rx: +m[1], tx: +m[2], t: Date.now() }
}
const grew = (a, b) => (b >= a ? b - a : b + 2 ** 32 - a) // some Windows builds keep 32-bit counters that wrap

let prevCpu = cpuTimes()
let prevNet = null

export async function sample() {
  const cpu = cpuTimes()
  const span = cpu.total - prevCpu.total
  const cpuPct = span > 0 ? 100 * (1 - (cpu.idle - prevCpu.idle) / span) : 0
  prevCpu = cpu

  const total = os.totalmem(), free = os.freemem() // freemem on Windows = available physical memory
  const d = await statfs(DRIVE)

  const n = await netBytes().catch(() => null)
  const sec = n && prevNet ? (n.t - prevNet.t) / 1000 : 0
  const net = sec > 0 ? { down: (grew(prevNet.rx, n.rx) * 8) / sec, up: (grew(prevNet.tx, n.tx) * 8) / sec } : null // bits/s
  prevNet = n

  return {
    cpu: Math.round(cpuPct),
    ram: Math.round(100 * (1 - free / total)), ramUsed: (total - free) / 2 ** 30, ramTotal: total / 2 ** 30,
    disk: Math.round(100 * (1 - d.bavail / d.blocks)), diskFree: (d.bavail * d.bsize) / 2 ** 30, diskTotal: (d.blocks * d.bsize) / 2 ** 30,
    drive: DRIVE.slice(0, 2),
    net,
  }
}
