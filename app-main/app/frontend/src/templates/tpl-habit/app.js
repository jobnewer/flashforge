let habits = [
  { id: 'h1', name: '阅读 20 分钟', streak: 12, doneToday: false },
  { id: 'h2', name: '晨间拉伸', streak: 4, doneToday: false },
];
let nextId = 3;

function render() {
  const completed = habits.filter((habit) => habit.doneToday).length;
  const progress = habits.length === 0 ? 0 : Math.round((completed / habits.length) * 100);
  document.getElementById('subtitle').textContent = `今日完成 ${progress}%`;
  document.getElementById('progressBar').style.width = `${progress}%`;
  document.getElementById('habits').innerHTML = habits.map((habit) => `
    <li>
      <label><input type="checkbox" data-id="${habit.id}" ${habit.doneToday ? 'checked' : ''} />${habit.name}</label>
      <span class="streak">${habit.streak} 天</span>
    </li>`).join('');
  document.querySelectorAll('input[type="checkbox"]').forEach((box) => {
    box.addEventListener('change', () => {
      habits = habits.map((habit) => habit.id === box.dataset.id
        ? { ...habit, doneToday: box.checked, streak: Math.max(0, habit.streak + (box.checked ? 1 : -1)) }
        : habit);
      render();
    });
  });
}

document.getElementById('addForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = document.getElementById('draft');
  const name = input.value.trim();
  if (!name) return;
  habits.push({ id: `h${nextId++}`, name, streak: 0, doneToday: false });
  input.value = '';
  render();
});

render();
