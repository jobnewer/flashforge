const form = document.getElementById('subscribeForm');
const email = document.getElementById('email');
const msg = document.getElementById('formMsg');

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
    msg.textContent = '请输入有效的邮箱地址';
    msg.style.color = '#ff9a9a';
    return;
  }
  msg.textContent = '已订阅，欢迎加入';
  msg.style.color = '#79d7a8';
  email.value = '';
});
