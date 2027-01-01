/* Navigate the grouped inbox and individual sent offers in the disposable fixture. */
const assert = require('node:assert/strict');

async function backToResponses(page) {
  const panel = page.locator('#cabinetPanel .cr-ready:visible');
  const back = panel.locator('[data-cr-back]:visible');
  if (await back.isVisible()) {
    await back.click();
    await panel.locator('.cr-row').first().waitFor({state:'visible'});
  }
}

async function openResponse(page, kind, requestId, listingId) {
  assert.ok(['l','t','r','q'].includes(kind));
  assert.ok(Number.isSafeInteger(requestId) && requestId > 0);
  const rowId = kind === 'l' || kind === 't' ? listingId : requestId;
  assert.ok(Number.isSafeInteger(rowId) && rowId > 0);
  const panel = page.locator('#cabinetPanel .cr-ready:visible');
  await panel.waitFor({state:'visible'});
  await backToResponses(page);
  await panel.locator('.cr-row[data-cr-open="'+kind+rowId+'"]').click();
  const offer = panel.locator('.cr-detail .cr-offer[data-cr-key="'+kind+requestId+'"]');
  await offer.waitFor({state:'visible'});
  return offer;
}

async function reviewAcceptance(page, offer, id) {
  await offer.locator('[data-cr-accept]').click();
  const dialog = page.locator('#crConfirm');
  await dialog.waitFor({state:'visible'});
  await dialog.getByText('№ '+id, {exact:true}).waitFor({state:'visible'});
  await dialog.locator('[data-cr-approve]').waitFor({state:'visible'});
  return dialog;
}

module.exports = {backToResponses, openResponse, reviewAcceptance};
