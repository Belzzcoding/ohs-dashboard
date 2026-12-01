const loginForm = document.getElementById("login-form");
const passwordInput = document.getElementById("password");
const passwordToggle = document.getElementById("login-password-toggle");

function showPassword(visible) {
    const label = visible ? "Sembunyikan password" : "Tampilkan password";
    passwordInput.type = visible ? "text" : "password";
    passwordToggle.classList.toggle("is-visible", visible);
    passwordToggle.setAttribute("aria-label", label);
    passwordToggle.title = label;
}

passwordToggle.hidden = false;
passwordToggle.addEventListener("click", () =>
    showPassword(passwordInput.type === "password"),
);

function clearLoginForm() {
    loginForm.reset();
    showPassword(false);
}

window.addEventListener("pagehide", clearLoginForm);
window.addEventListener("pageshow", (event) => {
    const navigation = performance.getEntriesByType("navigation")[0];
    if (
        event.persisted ||
        navigation?.type === "back_forward" ||
        navigation?.type === "reload"
    ) {
        setTimeout(clearLoginForm, 0);
    }
});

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
