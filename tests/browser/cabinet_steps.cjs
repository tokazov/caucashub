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
