export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function requireThat(condition, status, message) {
  if (!condition) throw new Problem(status, message);
}

export function text(value, max, label, required = false) {
  requireThat(value === undefined || typeof value === 'string', 400, 'Invalid ' + label + '.');
  const result = value?.trim() ?? '';
  requireThat(result.length <= max && (!required || result.length > 0), 400, 'Invalid ' + label + '.');
  return result;
}

export function flag(value, fallback) {
  if (value === undefined) return fallback;
  requireThat(typeof value === 'boolean', 400, 'Expected a yes or no value.');
  return value;
}

export function settings(input, now) {
  const name = text(input.name, 70, 'group name', true);
  const timeZone = text(input.timeZone, 65, 'event time zone', true);
  try {
    new Intl.DateTimeFormat('en', { timeZone }).format(now);
  } catch {
    throw new Problem(400, 'Choose a valid event time zone.');
  }
  const { joinAt, withdrawAt, giftAt } = input;
  const validDate = value => Number.isSafeInteger(value) && value <= now + 3 * 365 * 86_400_000;
  requireThat([joinAt, withdrawAt, giftAt].every(validDate) &&
    joinAt > now && withdrawAt >= joinAt && giftAt > withdrawAt, 400,
  'The joining deadline must be in the future, followed by the withdrawal deadline and then gifting day.');
  const budget = input.budget === undefined || input.budget === null || input.budget === '' ? null : input.budget;
  requireThat(budget === null || (typeof budget === 'number' && Number.isFinite(budget) &&
    budget >= 0 && budget <= 1_000_000), 400, 'Enter a budget from 0 to 1,000,000.');
  const currency = text(input.currency ?? 'USD', 3, 'currency', true).toUpperCase();
  requireThat(Intl.supportedValuesOf('currency').includes(currency), 400, 'Enter a valid currency code.');
  return { name, timeZone, joinAt, withdrawAt, giftAt, budget, currency,
    description: text(input.description, 320, 'description'),
    location: text(input.location, 180, 'gifting instructions') };
}

export function wishlist(input) {
  requireThat(Array.isArray(input.ideas) && input.ideas.length <= 5, 400, 'A wishlist can contain up to five ideas.');
  return {
    interests: text(input.interests, 180, 'interests'),
    favorites: text(input.favorites, 180, 'favorite things'),
    preferences: text(input.preferences, 180, 'preferences'),
    avoid: text(input.avoid, 180, 'things to avoid'),
    ideas: input.ideas.map(idea => {
      requireThat(idea && typeof idea === 'object', 400, 'Invalid gift idea.');
      const label = text(idea.label, 65, 'gift idea', true);
      const link = text(idea.link, 220, 'gift link');
      if (link) {
        let url;
        try { url = new URL(link); } catch { throw new Problem(400, 'Enter a valid gift link.'); }
        requireThat(['http:', 'https:'].includes(url.protocol) && !url.username && !url.password, 400,
          'Gift links must use HTTP or HTTPS.');
      }
      return { label, link };
    })
  };
}
