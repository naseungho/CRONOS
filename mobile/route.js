import { parseTodo, parseEvent, parseRemove, parseBareTodo } from '../src/commands.js'

// Same order as the desktop handle(): todo -> event -> remove, then a bare "X 추가해줘" as a todo; everything else is friend chat.
export function route(cmd, now) {
  const todo = parseTodo(cmd)
  if (todo) return { kind: 'todo', todo }
  const event = parseEvent(cmd, now)
  if (event) return { kind: 'event', event }
  const remove = parseRemove(cmd)
  if (remove) return { kind: 'remove', remove }
  const bare = parseBareTodo(cmd)
  if (bare) return { kind: 'todo', todo: bare }
  return { kind: 'chat', text: cmd }
}
