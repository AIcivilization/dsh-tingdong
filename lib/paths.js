// lib/paths.js — 数据放哪、外部程序在哪
//
// 课程都在 ~/.dsh/dsh-tingdong/lessons/<id>/ 下：lesson.json（句子、翻译、讲解）、
// progress.json（每句的复习进度）、audio.mp3（压缩过的单声道音频，原文件拔掉移动硬盘也能听）。
// 环境变量 DSH_TINGDONG_HOME 可以换位置（测试用）。

import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export function dataRoot() {
  return process.env.DSH_TINGDONG_HOME || join(homedir(), '.dsh', 'dsh-tingdong')
}

export const lessonsDir = () => join(dataRoot(), 'lessons')
export const lessonDir = id => join(lessonsDir(), id)
export const uploadsDir = () => join(dataRoot(), 'uploads')

/** 课程 id：只允许字母数字和 -，防止路径穿越 */
export const ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/

/**
 * 找 ffmpeg：配置 > 环境变量 > PATH > 常见安装位置。
 * DSH 桌面版从 Dock 启动时 PATH 很短（没有 /opt/homebrew/bin），所以常见位置要自己找。
 */
export function findFfmpeg(configured) {
  const candidates = []
  if (configured) candidates.push(configured)
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH)
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  for (const dir of String(process.env.PATH || '').split(delimiter)) if (dir) candidates.push(join(dir, exe))
  candidates.push(
    '/opt/homebrew/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/usr/bin/ffmpeg',
    join(homedir(), 'bin', 'ffmpeg'),
    join(homedir(), '.local', 'bin', 'ffmpeg'),
    'C:\\ffmpeg\\bin\\ffmpeg.exe',
  )
  if (process.platform === 'win32') candidates.push(...windowsFfmpeg())
  return candidates.find(p => existsSync(p)) || null
}

/**
 * Windows：winget、Chocolatey、Scoop 装的 ffmpeg 在哪。装完后 DSH 进程的 PATH 还是旧的，
 * 所以直接去这些地方找，用户装好点「重新检查」就行，不用重启 DSH
 */
function windowsFfmpeg() {
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  const out = [
    join(local, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe'),
    join(process.env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin', 'ffmpeg.exe'),
    join(homedir(), 'scoop', 'shims', 'ffmpeg.exe'),
  ]
  // winget 的包目录：Packages\Gyan.FFmpeg_xxx\ffmpeg-7.x-full_build\bin\ffmpeg.exe
  try {
    const pkgs = join(local, 'Microsoft', 'WinGet', 'Packages')
    for (const p of readdirSync(pkgs)) {
      if (!/ffmpeg/i.test(p)) continue
      for (const d of readdirSync(join(pkgs, p))) out.push(join(pkgs, p, d, 'bin', 'ffmpeg.exe'))
    }
  } catch { /* 没装过 winget 的包 */ }
  return out
}

/** 系统自带的 tar：Windows 10 以上是 System32\tar.exe（能解 zip、tar.bz2）；PATH 里 Git 带的 GNU tar 会把 C:\ 当成远程主机 */
export function systemTar() {
  if (process.platform === 'win32') {
    const sys = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    if (existsSync(sys)) return sys
  }
  return ['/usr/bin/tar', '/bin/tar'].find(p => existsSync(p)) || 'tar'
}

export const FFMPEG_HINT =
  '找不到 ffmpeg（处理音频要用）。Windows 上在 PowerShell 里执行 winget install --id Gyan.FFmpeg -e，Mac 上执行 brew install ffmpeg，Linux / VPS 上执行 sudo apt install ffmpeg；装在别处可以在插件配置里填 ffmpeg 的完整路径。'
