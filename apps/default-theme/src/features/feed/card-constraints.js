export const CARD_CONTENT_MAX_LENGTH = 1000;

export function countCardContentCodePoints(value) {
  return Array.from(String(value ?? '')).length;
}
