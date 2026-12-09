// Live Busan weather from Open-Meteo (free, no API key, CORS-enabled)
export const CITY = '부산'
const API = 'https://api.open-meteo.com/v1/forecast?latitude=35.1796&longitude=129.0756'
  + '&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min'
  + '&timezone=Asia%2FSeoul&forecast_days=2'

// WMO weather code → [label for the panel, phrase for spoken replies]
const CODES = [
  [[0], '맑음', '맑아요'],
  [[1], '대체로 맑음', '대체로 맑아요'],
  [[2], '구름 조금', '구름이 조금 있어요'],
  [[3], '흐림', '흐려요'],
  [[45, 48], '안개', '안개가 껴 있어요'],
  [[51, 53, 55], '이슬비', '이슬비가 내려요'],
  [[56, 57, 66, 67], '어는 비', '어는 비가 내려요'],
  [[61], '약한 비', '비가 조금 내려요'],
  [[63], '비', '비가 내려요'],
  [[65], '강한 비', '비가 많이 내려요'],
  [[71], '약한 눈', '눈이 조금 내려요'],
  [[73, 77], '눈', '눈이 내려요'],
  [[75], '많은 눈', '눈이 많이 내려요'],
  [[80, 81, 82], '소나기', '소나기가 내려요'],
  [[85, 86], '소낙눈', '소낙눈이 내려요'],
  [[95], '뇌우', '천둥번개가 쳐요'],
  [[96, 99], '우박·뇌우', '우박과 천둥번개가 있어요'],
]
export const describe = (code) => {
  const row = CODES.find(([codes]) => codes.includes(code))
  return { label: row?.[1] ?? '알 수 없음', phrase: row?.[2] ?? '날씨를 알 수 없어요' }
}

export async function fetchWeather() {
  const r = await fetch(API)
  if (!r.ok) throw new Error(`날씨 서버 응답 ${r.status}`)
  const { current, daily } = await r.json()
  const round = Math.round
  return {
    temp: round(current.temperature_2m),
    code: current.weather_code,
    today: { max: round(daily.temperature_2m_max[0]), min: round(daily.temperature_2m_min[0]) },
    tomorrow: { code: daily.weather_code[1], max: round(daily.temperature_2m_max[1]), min: round(daily.temperature_2m_min[1]) },
  }
}

// Spoken answer; "도" instead of "°C" so the TTS reads it naturally
// 비서 모드 answers (desktop and phone). ponytail: keyword mock, replace with the real assistant API call
export function reply(cmd, events, todos, weather) {
  if (cmd.includes('일정')) return !events.length ? '오늘 등록된 일정이 없어요.' : `오늘 일정은 ${events.length}개예요. ${events.map((e) => `${e.time} ${e.title}`).join(', ')}.`
  if (cmd.includes('할 일')) {
    const left = todos.filter((t) => !t.done).map((t) => t.text)
    return left.length ? `남은 할 일은 ${left.length}개예요. ${left.join(', ')}.` : '남은 할 일이 없어요.'
  }
  if (cmd.includes('날씨')) return weatherReply(weather)
  return null
}

export function weatherReply(w) {
  if (!w) return `${CITY} 날씨를 아직 가져오지 못했어요. 인터넷 연결을 확인해 주세요.`
  return `${CITY}은 지금 ${w.temp}도이고, ${describe(w.code).phrase}. `
    + `오늘 최고 ${w.today.max}도, 최저 ${w.today.min}도예요. `
    + `내일은 ${describe(w.tomorrow.code).phrase}. 최고 ${w.tomorrow.max}도, 최저 ${w.tomorrow.min}도예요.`
}
