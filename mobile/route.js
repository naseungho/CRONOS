import { parseTodo, parseEvent, parseRemove } from '../src/commands.js'

// Same order as the desktop handle(): todo -> event -> remove; everything else is friend chat.
export function route(cmd, now) {
  const todo = parseTodo(cmd)
  if (todo) return { kind: 'todo', todo }
  const event = parseEvent(cmd, now)
  if (event) return { kind: 'event', event }
  const remove = parseRemove(cmd)
  if (remove) return { kind: 'remove', remove }
  return { kind: 'chat', text: cmd }
}
