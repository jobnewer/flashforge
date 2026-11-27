const LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
let board = Array(9).fill(null);
let turn = 'X';
let score = { X: 0, O: 0, draw: 0 };
let settled = false;

function winner() {
  for (const [a, b, c] of LINES) {
    if (board[a] && board[a] === board[b] && board[a] === board[c]) return { player: board[a], line: [a, b, c] };
  }
  return null;
}

function render() {
  const result = winner();
  const draw = !result && board.every(Boolean);
  document.getElementById('board').innerHTML = board.map((cell, i) => `
    <button class="cell ${cell ? cell.toLowerCase() : ''} ${result && result.line.includes(i) ? 'win' : ''}" data-i="${i}">${cell || ''}</button>`).join('');
  document.querySelectorAll('.cell').forEach((button) => button.addEventListener('click', () => play(Number(button.dataset.i))));
  document.getElementById('status').textContent = result ? `${result.player} 获胜` : draw ? '平局' : `${turn} 落子`;
  document.getElementById('scoreX').textContent = score.X;
  document.getElementById('scoreO').textContent = score.O;
  document.getElementById('history').textContent = `平局 ${score.draw} 次`;
  settled = Boolean(result) || draw;
}

function play(index) {
  if (board[index] || settled) return;
  board[index] = turn;
  const result = winner();
  if (result) {
    score[result.player] += 1;
  } else if (board.every(Boolean)) {
    score.draw += 1;
  } else {
    turn = turn === 'X' ? 'O' : 'X';
  }
  render();
}

document.getElementById('restart').addEventListener('click', () => {
  board = Array(9).fill(null);
  turn = 'X';
  render();
});
document.getElementById('resetScore').addEventListener('click', () => {
  score = { X: 0, O: 0, draw: 0 };
  render();
});

render();
