const messages = new Map([
    ["invalid", "Username atau password salah."],
    ["slow", "Terlalu banyak percobaan. Coba lagi dalam beberapa menit."],
    ["unavailable", "Layanan login belum tersedia. Coba lagi nanti."],
]);

const statusCode = new URLSearchParams(location.search).get("login");
const message = messages.get(statusCode);
if (message) {
    const feedback = document.getElementById("login-feedback");
    feedback.textContent = message;
    feedback.hidden = false;
}
