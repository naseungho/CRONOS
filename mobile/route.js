import { parseTodo, parseEvent, parseRemove, parseBareTodo, parseOpen } from '../src/commands.js'

// Same order as the desktop handle(): mode switch, todo -> event -> remove -> open an app or file, then a bare "X 추가해줘" as a todo; everything else is friend chat.
export function route(cmd, now) {
  const mode = cmd.match(/^\s*(대화|비서)\s*모드/)?.[1]
  if (mode) return { kind: 'mode', mode: mode === '대화' ? 'chat' : 'assistant' }
  const todo = parseTodo(cmd)
  if (todo) return { kind: 'todo', todo }
  const event = parseEvent(cmd, now)
  if (event) return { kind: 'event', event }
  const remove = parseRemove(cmd)
  if (remove) return { kind: 'remove', remove }
  const open = parseOpen(cmd)
  if (open) return { kind: 'open', open }
  const bare = parseBareTodo(cmd)
  if (bare) return { kind: 'todo', todo: bare }
  return { kind: 'chat', text: cmd }
}
