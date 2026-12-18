const copy = {
  registered: ['updates', 'You’re registered', 'You’re on the list for this Secret Santa exchange.', 'group'],
  closed: [null, 'Registration closed', 'This exchange is no longer accepting participants.', 'group'],
  assignment: ['updates', 'Your Secret Santa assignment is ready', 'Sign in to unwrap your private assignment.', 'reveal'],
  reassigned: ['updates', 'Your Secret Santa recipient changed', 'A participant withdrew. Sign in to see your current recipient.', 'reveal'],
  request: ['withdrawals', 'Withdrawal request submitted', 'A withdrawal request is ready to review in your exchange.', 'group'],
  requestReceipt: ['withdrawals', 'Withdrawal request submitted', 'Your organizer has been notified. Your assignment stays active while they review it.', 'group'],
  approved: ['withdrawals', 'Withdrawal approved', 'Your withdrawal from the exchange was approved.', 'inbox'],
  rejected: ['withdrawals', 'Withdrawal declined', 'Your withdrawal request was declined. Your existing assignment still applies.', 'group'],
  repairOrganizer: [null, 'Withdrawal needs review', 'The current rules prevent a valid reassignment. The current draw is still in effect.', 'group'],
  repairMember: [null, 'Your withdrawal needs review', 'The organizer needs to review your withdrawal. Your current assignment still applies.', 'group'],
  drawFailed: [null, 'The exchange could not be drawn', 'Review the participant count and directional exclusions before retrying.', 'group'],
  reminder: ['reminders', 'Gifting day is coming up', 'Check the exchange for the time, location and gifting instructions.', 'group'],
  cancelled: [null, 'Exchange cancelled', 'Your organizer cancelled this Secret Santa exchange.', 'group'],
};

export const emailCategories = ['updates', 'withdrawals', 'reminders'];

export function describe(type, groupId) {
  const [category, title, message, target] = copy[type];
  return { category, title, message, path: target === 'inbox' ? '/notifications' :
    '/groups/' + groupId + (target === 'reveal' ? '/reveal' : '') };
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

export function renderEmail(notification, origin) {
  const url = new URL(notification.path, origin).href;
  const settings = new URL('/settings', origin).href;
  const { title, groupName, message } = notification;
  const action = notification.path.endsWith('/reveal') ? 'Open my private assignment' :
    notification.path === '/notifications' ? 'View my notifications' : 'Open my exchange';
  const text = [title, groupName, message, action + ': ' + url, 'Email preferences: ' + settings].join('\n\n');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;background:#0b1632;color:#f2f8ff;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#13244a;border:2px solid #365583">
<tr><td style="background:#101d3c;color:#d5f2ff;padding:24px 28px;border-bottom:2px solid #365583;font:bold 19px 'Courier New',monospace"><span aria-hidden="true" style="color:#9bdcff">❄</span> &nbsp; Secret Santa, Sorted</td></tr>
<tr><td style="padding:30px 28px;color:#f2f8ff"><p style="margin:0;color:#9bdcff;font-weight:bold;font-size:14px">${escapeHtml(groupName)}</p>
<h1 style="font:bold 28px 'Courier New',monospace;margin:12px 0">${escapeHtml(title)}</h1><p style="font-size:16px;line-height:1.6">${escapeHtml(message)}</p>
<p style="margin:24px 0 10px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#9bdcff;border:2px solid #d5f2ff;color:#0b1632;text-decoration:none;padding:13px 18px;font-weight:bold">${action}</a></p></td></tr>
<tr><td style="padding:18px 28px;background:#101d3c;font-size:13px"><a href="${escapeHtml(settings)}" style="color:#d5f2ff">Manage email preferences</a></td></tr></table>
</td></tr></table></body></html>`;
  return { subject: title, text, html };
}
