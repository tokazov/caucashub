/* Shared interactions with the responsive header on the localhost fixture. */
const mobile = page => page.viewportSize().width <= 768;

async function reveal(page) {
  if (mobile(page)) {
    await page.locator('.header').evaluate(el => {
      if (el.closest('.header-compact') || el.getBoundingClientRect().top < 0) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    });
  }
}

async function click(page, selector) {
  await reveal(page);
  await page.locator(selector).click();
}

async function auth(page, register) {
  if (!mobile(page)) return click(page, register ? '#btnReg' : '#btnLogin');
  await click(page, '#mobileAuthBtn');
  const choice = page.locator('#mobileAuthChoice');
  await choice.locator(register ? '#mobileRegister' : '#mobileSignIn').click();
  await choice.waitFor({ state: 'hidden' });
}

async function waitForGuest(page) {
  await reveal(page);
  await page.locator(mobile(page) ? '#mobileAuthBtn' : '#btnLogin').waitFor({ state: 'visible' });
}

function languageButton(page, language) {
  return page.locator(`#mobileLangMenu .lang-btn[onclick*="'${language}'"]`);
}

async function language(page, code) {
  if (mobile(page)) await click(page, '#mobileLangBtn');
  const name = mobile(page) ? (code === 'ge' ? 'ქართული' : 'Русский') : code.toUpperCase();
  const menu = page.locator('#mobileLangMenu');
  await menu.getByRole('button', { name, exact: true }).click();
  if (mobile(page)) await menu.waitFor({ state: 'hidden' });
  await page.locator(code === 'ge' ? 'html[lang="ka"]' : 'html[lang="ru"]').waitFor({ state: 'attached' });
}

module.exports = { click, login: page => auth(page, false), register: page => auth(page, true),
  waitForGuest, language, languageButton };
