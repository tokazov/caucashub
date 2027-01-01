/* Open the cabinet through its visible controls. Keep the same assertions
 * when running a journey against a pre-redesign fixture. */
module.exports = async function openCabinetTab(page, tab) {
  const panel = page.locator('#cabinetPanel');
  const content = panel.locator('#cabTab-' + tab);
  await panel.waitFor({state: 'visible'});
  if (await panel.locator('#cabinetTabs').isVisible()) {
    await panel.locator(`#cabinetTabs .cab-tab[onclick*="switchCabTab('${tab}'"]`).click();
  } else {
    // In portrait a conversation occupies the whole cabinet until the user
    // returns to the list. The full menu then lives in a modal sheet.
    const back = panel.locator('.platform-message-back');
    if (tab === 'messages' && await content.isVisible() && await back.isVisible()) return;
    if (await back.isVisible()) await back.click();
    const menu = panel.locator('[data-cc="menu"]');
    let navigation = panel.locator('.cab-side');
    if (await menu.isVisible()) {
      await menu.click();
      navigation = page.locator('#cabSheet .cc-mobile-menu');
    }
    await navigation.waitFor({state: 'visible'});
    const group = {
      'transport-requests-in': 'inbox',
      'transport-requests-out': 'responses',
      'transport-subs': 'subscriptions',
      payments: 'pricing'
    }[tab];
    const button = name => `[data-cc="tab:${name}"]`;
    // For a shipper, Sent can open the transport requests directly.
    const direct = navigation.locator(button(tab));
    if (!group || await direct.isVisible()) {
      await direct.click();
    } else {
      await navigation.locator(button(group)).click();
      const sections = tab === 'transport-requests-in' ? '#cabTab-inbox' : '.cc-sub';
      await panel.locator(sections).locator(button(tab)).click();
    }
  }
  await content.waitFor({state: 'visible'});
};

// My Loads has a separate detail screen on mobile. Return to the list
// before using the bottom navigation or selecting another shipment.
async function backToLoads(page) {
  const back = page.locator('#cabTab-loads [data-ml="back"]:visible');
  if (await back.isVisible()) {
    await back.click();
    await page.locator('#cabTab-loads [data-ml="open"]').first().waitFor({state: 'visible'});
  }
}

function loadMarker(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw Error('A numeric fixture load ID is required');
  return '#cabTab-loads [data-ml="open"][data-id="' + id + '"]';
}

async function openLoad(page, id) {
  await backToLoads(page);
  await page.locator(loadMarker(id)).click();
  const detail = page.locator('#cabTab-loads .ml-detail[data-id="' + id + '"]');
  await detail.waitFor({state: 'visible'});
  return detail;
}

async function editLoad(page, id) {
  const detail = await openLoad(page, id);
  await detail.locator('[data-ml="edit"]').click();
  await page.locator('#postOverlay').waitFor({state: 'visible'});
}

async function backToTransport(page) {
  const back = page.locator('#myTransportList [data-mt="back"]:visible');
  if (await back.isVisible()) {
    await back.click();
    await page.locator('#myTransportList [data-mt="open"]').first().waitFor({state: 'visible'});
  }
}

async function openTransport(page, id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw Error('A numeric fixture offer ID is required');
  await backToTransport(page);
  await page.locator('#myTransportList [data-mt="open"][data-id="' + id + '"]').click();
  const detail = page.locator('#myTransportList .mt-detail[data-id="' + id + '"]');
  await detail.waitFor({state: 'visible'});
  return detail;
}

Object.assign(module.exports, {backToLoads, loadMarker, openLoad, editLoad, backToTransport, openTransport});
