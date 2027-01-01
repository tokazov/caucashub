/* Navigate the real list/detail UI in disposable two-party journeys. */
const assert = require('node:assert/strict');

async function backToDeals(page) {
  const back = page.locator('#myDealsList [data-cd-back]');
  if (await back.isVisible()) {
    await back.click();
    await page.locator('#myDealsList .cd-row').first().waitFor({state:'visible'});
  }
}

async function openDeal(page, id, number) {
  assert.ok(Number.isSafeInteger(id) && id > 0);
  const detail = page.locator('#myDealsList .cd-detail.cab-deal-card[data-deal-id="'+id+'"]');
  if (!await detail.isVisible()) {
    await backToDeals(page);
    await page.locator('#myDealsList .cd-row[data-deal-id="'+id+'"]').click();
  }
  const card = number ? detail.filter({hasText:number}) : detail;
  await card.waitFor({state:'visible'});
  return card;
}

module.exports = {backToDeals, openDeal};
