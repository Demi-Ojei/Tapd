/* Sets the saved theme before the page paints, so there's no flash. */
try { if (localStorage.getItem("tapd_theme") === "dark") document.documentElement.dataset.theme = "dark"; } catch (e) {}
