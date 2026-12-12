// Состояние турнира и ссылки на элементы страницы.
let players = [], history = [], pairings = [], totalRounds = 0;
let pairingError = '', colorWarning = false;
const $ = id => document.getElementById(id);
const resultText = { white: '1–0', black: '0–1', draw: '½–½', bye: 'BYE (+1)' };
const pairKey = (a, b) => [a, b].sort((x, y) => x - y).join(':');

// Аналог calculate_buchholz и apply_results из Python.
// Пересчитываем всё из истории, чтобы можно было отменить последний тур.
function recalculate() {
  for (const p of players) { p.score = 0; p.buchholz = 0; }
  const byId = new Map(players.map(p => [p.id, p]));
  for (const round of history) {
    for (const pair of round) {
      const a = byId.get(pair.white), b = byId.get(pair.black);
      if (pair.result === 'bye' || pair.result === 'white') a.score += 1;
      if (pair.result === 'black') b.score += 1;
      if (pair.result === 'draw') { a.score += 0.5; b.score += 0.5; }
    }
  }
  for (const round of history) {
    for (const pair of round) {
      if (pair.black === null) continue; // Учебный Бухгольц: BYE даёт 0.
      const a = byId.get(pair.white), b = byId.get(pair.black);
      a.buchholz += b.score;
      b.buchholz += a.score;
    }
  }
}

// Личные встречи: сравниваем только игроков с равными очками и Бухгольцем.
function calculateDirectEncounter() {
  const groups = new Map();
  for (const p of players) {
    p.direct = null;
    const key = `${p.score}:${p.buchholz}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const games = new Map();
  for (const round of history) {
    for (const pair of round) {
      if (pair.black !== null) games.set(pairKey(pair.white, pair.black), pair);
    }
  }
  for (const group of groups.values()) {
    // Для нескольких игроков коэффициент применяется только при наличии всех встреч.
    if (group.length < 2 || !group.every(a => group.every(b =>
      a.id === b.id || games.has(pairKey(a.id, b.id))))) continue;
    for (const a of group) {
      a.direct = 0;
      for (const b of group) {
        if (a.id === b.id) continue;
        const pair = games.get(pairKey(a.id, b.id));
        if (pair.result === 'draw') a.direct += 0.5;
        else if ((pair.result === 'white' && pair.white === a.id) ||
                 (pair.result === 'black' && pair.black === a.id)) a.direct += 1;
      }
    }
  }
}
function standings() {
  calculateDirectEncounter();
  return [...players].sort((a, b) => b.score - a.score || b.buchholz - a.buchholz
    || (b.direct ?? 0) - (a.direct ?? 0) || a.id - b.id);
}

// Аналоги get_color_history и get_preferred_color.
function getColorHistory(id) {
  const colors = [];
  for (const round of history) {
    for (const pair of round) {
      if (pair.black === null) continue;
      if (pair.white === id) colors.push('white');
      if (pair.black === id) colors.push('black');
    }
  }
  return colors;
}
function colorPenalty(colors, color) {
  const balance = colors.filter(c => c === 'white').length - colors.filter(c => c === 'black').length;
  const next = balance + (color === 'white' ? 1 : -1);
  const third = colors.slice(-2).length === 2 && colors.slice(-2).every(c => c === color);
  // 100 — нарушение ограничения, остальное — предпочтение цвета.
  return (third ? 100 : 0) + (Math.abs(next) > 2 ? 100 : 0)
    + Math.abs(next) * 2 + (colors.at(-1) === color ? 1 : 0);
}
function assignColors(a, b, colors) {
  const ab = colorPenalty(colors.get(a.id), 'white') + colorPenalty(colors.get(b.id), 'black');
  const ba = colorPenalty(colors.get(b.id), 'white') + colorPenalty(colors.get(a.id), 'black');
  return ab <= ba ? { white: a.id, black: b.id, penalty: ab } : { white: b.id, black: a.id, penalty: ba };
}

// Подбор пар с возвратом: если последним игрокам не досталось соперника,
// пробуем другой вариант. Повторные встречи запрещены даже при тупике.
function getPairings() {
  const sorted = standings().filter(p => p.joinRound <= history.length + 1)
    .sort((a, b) => b.score - a.score || a.id - b.id);
  const played = new Set(), hadBye = new Set();
  const colors = new Map(sorted.map(p => [p.id, getColorHistory(p.id)]));
  for (const round of history) {
    for (const p of round) {
      if (p.black === null) hadBye.add(p.white);
      else played.add(pairKey(p.white, p.black));
    }
  }
  // BYE предпочитаем дать игроку с меньшим количеством очков.
  const byes = sorted.length % 2 ? [...sorted].reverse().filter(p => !hadBye.has(p.id)) : [null];
  let visited = 0;
  const limit = 100000;
  function search(remaining, strict, failed) {
    if (!remaining.length) return [];
    if (++visited > limit) return null;
    const key = remaining.map(p => p.id).join(',');
    if (failed.has(key)) return null;
    const a = remaining[0];
    const candidates = remaining.slice(1).filter(b => !played.has(pairKey(a.id, b.id)))
      .map(b => ({ b, pair: assignColors(a, b, colors) }))
      .filter(c => !strict || c.pair.penalty < 100)
      .sort((x, y) => Number(x.pair.penalty >= 100) - Number(y.pair.penalty >= 100)
        || Math.abs(a.score - x.b.score) - Math.abs(a.score - y.b.score)
        || x.pair.penalty - y.pair.penalty || x.b.id - y.b.id);
    for (const { b, pair } of candidates) {
      const rest = search(remaining.filter(p => p.id !== a.id && p.id !== b.id), strict, failed);
      if (rest !== null) return [{ ...pair, result: '' }, ...rest];
      if (visited > limit) return null;
    }
    failed.add(key);
    return null;
  }
  // Сначала соблюдаем ограничения цвета у обоих игроков. Если это невозможно,
  // допускаем исключение цвета с предупреждением, но не повтор встречи или BYE.
  for (const strict of [true, false]) {
    visited = 0;
    const failed = new Set();
    for (const bye of byes) {
      const result = search(sorted.filter(p => p.id !== bye?.id), strict, failed);
      if (result !== null) {
        if (bye) result.push({ white: bye.id, black: null, result: 'bye', penalty: 0 });
        return { pairs: result, warning: result.some(p => p.penalty >= 100), error: '' };
      }
      if (visited > limit) break;
    }
  }
  return { pairs: [], warning: false, error: 'Не удалось найти полный набор пар без повторных встреч и повторного BYE. Можно отменить последний тур или начать новый турнир с меньшим числом туров.' };
}
function nextRound() {
  pairingError = ''; colorWarning = false;
  if (history.length >= totalRounds) { pairings = []; return; }
  const next = getPairings();
  pairings = next.pairs; colorWarning = next.warning; pairingError = next.error;
}

// Отображение таблиц. Здесь используются только числа и фиксированные строки.
function renderStandings() {
  $('standings').innerHTML = standings().map((p, i) => `<tr><td>${i + 1}</td><td>Игрок ${p.id}${p.joinRound > 1 ? `<span class="join-label">${p.joinRound > history.length + 1 ? "Вступит" : "Вступил"} с тура ${p.joinRound}</span>` : ""}</td><td class="score">${p.score.toFixed(1)}</td><td>${p.buchholz.toFixed(1)}</td><td>${p.direct === null ? "—" : p.direct.toFixed(1)}</td></tr>`).join('');
  $('standings-round').textContent = `После ${history.length} из ${totalRounds} туров`;
}
function renderPairings() {
  $('pairings').innerHTML = pairings.map((p, i) => `<tr><td>${p.black === null ? '—' : i + 1}</td><td>${p.black === null ? '' : '<span class="piece white"></span>'}Игрок ${p.white}</td><td>${p.black === null ? 'Без соперника' : '<span class="piece black"></span>Игрок ' + p.black}</td><td>${p.black === null ? '<span class="tag">BYE +1</span>' : `<div class="result-options" role="group" aria-label="Результат доски ${i + 1}">${['white', 'draw', 'black'].map(v => `<label><input type="radio" name="board-${i}" data-index="${i}" value="${v}" ${p.result === v ? 'checked' : ''}><span>${resultText[v]}</span></label>`).join('')}</div>`}</td></tr>`).join('');
  updateResultCount();
}
// Если уже есть введённые результаты, не меняем пары текущего тура.
function hasResults() {
  return pairings.some(p => p.black !== null && p.result);
}
function updateAddPlayer() {
  const round = history.length + 1;
  const disabled = history.length >= totalRounds || players.length >= 64
    || (round === totalRounds && hasResults());
  $('add-player').disabled = disabled;
  const waiting = players.filter(p => p.joinRound > round);
  const message = waiting.length ? waiting.map(p => `Игрок ${p.id} вступит с тура ${p.joinRound}`).join('; ') + '. ' : '';
  const hint = history.length >= totalRounds ? '' : players.length >= 64 ? 'Достигнут лимит: 64 игрока.'
    : disabled ? 'В последнем туре с введёнными результатами добавление недоступно.'
    : hasResults() ? 'Новый игрок начнёт со следующего тура.' : 'Добавление игрока изменит пары текущего тура.';
  $('join-info').textContent = message + hint;
  $('join-info').hidden = !(message || hint);
}
function updateResultCount() {
  const games = pairings.filter(p => p.black !== null);
  const done = games.filter(p => p.result).length;
  $('result-count').textContent = `${done} / ${games.length} партий`;
  $('finish-round').disabled = done !== games.length || !pairings.length;
  updateAddPlayer();
}
function renderHistory() {
  $('history').innerHTML = history.length ? history.map((round, i) => `<details ${i === history.length - 1 ? 'open' : ''}><summary>Тур ${i + 1}</summary><div class="table-scroll"><table><thead><tr><th>Белые / участник BYE</th><th>Чёрные</th><th>Результат</th></tr></thead><tbody>${round.map(p => `<tr><td>Игрок ${p.white}</td><td>${p.black === null ? '—' : 'Игрок ' + p.black}</td><td>${resultText[p.result]}</td></tr>`).join('')}</tbody></table></div></details>`).join('') : '<p class="muted">Здесь появятся результаты завершённых туров.</p>';
}
function render() {
  const finished = history.length === totalRounds;
  $('status').textContent = finished ? 'Турнир завершён' : pairingError ? 'Подбор пар остановлен' : `Тур ${history.length + 1} из ${totalRounds}`;
  $('progress-text').textContent = `${players.length} игроков · завершено ${history.length} из ${totalRounds} туров`;
  $('progress').max = totalRounds; $('progress').value = history.length;
  $('undo').disabled = history.length === 0;
  $('round-panel').hidden = finished || !!pairingError;
  $('standings-title').textContent = finished ? 'Итоговая таблица' : 'Турнирная таблица';
  const warning = pairingError || (colorWarning ? 'Для формирования пар пришлось допустить исключение по цвету фигур. Повторных встреч нет.' : '');
  $('notice').textContent = warning; $('notice').hidden = !warning;
  const min = Math.max(1, history.length);
  const max = players.length % 2 ? players.length : players.length - 1;
  $('new-round-count').min = min;
  $('new-round-count').max = max;
  $('new-round-count').value = totalRounds;
  $('change-round-limit').textContent = `Допустимо: ${min}–${max} туров.`;
  renderStandings(); renderPairings(); renderHistory();
}
function updateLimit() {
  const count = Number($('player-count').value);
  const max = count % 2 ? count : count - 1;
  $('round-count').max = Math.max(1, max);
  $('round-limit').textContent = count >= 2 && count <= 64 && Number.isInteger(count) ? `От 1 до ${max} туров без повторных встреч (теоретический максимум).` : 'Допустимо от 2 до 64 игроков.';
}
$('player-count').addEventListener('input', updateLimit);
$('setup-form').addEventListener('submit', event => {
  event.preventDefault();
  const count = Number($('player-count').value), rounds = Number($('round-count').value);
  if (!Number.isInteger(count) || count < 2 || count > 64 || !Number.isInteger(rounds) || rounds < 1 || rounds > (count % 2 ? count : count - 1)) return;
  totalRounds = rounds;
  players = Array.from({ length: count }, (_, i) => ({ id: i + 1, score: 0, buchholz: 0, joinRound: 1 }));
  history = [];
  $('tournament').hidden = false;
  for (const id of ['player-count', 'round-count', 'start']) $(id).disabled = true;
  nextRound(); render();
});
$('pairings').addEventListener('change', event => {
  if (!event.target.matches('input[type=radio][data-index]')) return;
  pairings[Number(event.target.dataset.index)].result = event.target.value;
  updateResultCount();
});
$('results-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!pairings.length || pairings.some(p => !p.result)) return;
  history.push(pairings.map(p => ({ ...p })));
  recalculate(); nextRound(); render();
});
// Меняем план турнира, не затрагивая историю и текущую жеребьёвку.
$('change-rounds-form').addEventListener('submit', event => {
  event.preventDefault();
  const rounds = Number($('new-round-count').value);
  const max = players.length % 2 ? players.length : players.length - 1;
  if (!Number.isInteger(rounds) || rounds < Math.max(1, history.length) || rounds > max) return;
  if (rounds === totalRounds) return;
  const finished = history.length === totalRounds;
  if (rounds === history.length && !finished && !confirm(
    'Завершить турнир? Текущий незавершённый тур будет отменён.')) {
    $('new-round-count').value = totalRounds;
    return;
  }
  totalRounds = rounds;
  // При продлении завершённого турнира формируем следующий тур.
  if (finished || rounds === history.length || pairingError) nextRound();
  render();
});
$('add-player').addEventListener('click', () => {
  if (history.length >= totalRounds || players.length >= 64) return;
  const started = hasResults();
  const joinRound = history.length + (started ? 2 : 1);
  if (joinRound > totalRounds) return;
  const id = players.length + 1;
  const message = started
    ? `Добавить игрока ${id} с тура ${joinRound}? Пары текущего тура сохранятся.`
    : `Добавить игрока ${id} с тура ${joinRound}? Пары текущего тура будут пересчитаны. Подтвердите, если партии ещё не начались.`;
  if (!confirm(message)) return;
  players.push({ id, score: 0, buchholz: 0, joinRound });
  if (!started) nextRound();
  render();
});
$('undo').addEventListener('click', () => {
  if (!history.length || !confirm('Отменить последний завершённый тур? Введённые результаты текущего тура будут потеряны.')) return;
  pairings = history.pop(); pairingError = '';
  colorWarning = pairings.some(p => p.penalty >= 100);
  recalculate(); render();
});
$('reset').addEventListener('click', () => {
  if (!confirm('Начать новый турнир? Текущие результаты будут удалены.')) return;
  players = []; history = []; pairings = [];
  $('tournament').hidden = true;
  for (const id of ['player-count', 'round-count', 'start']) $(id).disabled = false;
  updateLimit();
});
updateLimit();
