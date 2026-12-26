/** Sri Lankan NIC: old form 9 digits + V/X, new form 12 digits. */
export type NicInfo = { key: string; birthDate: string; gender: 'male' | 'female' };

export function parseNic(input: string): NicInfo | null {
  const s = input.trim().toUpperCase().replace(/[\s-]/g, '');
  let key: string;
  if (/^\d{9}[VX]$/.test(s)) key = `19${s.slice(0, 5)}0${s.slice(5, 9)}`;
  else if (/^(19|20)\d{10}$/.test(s)) key = s;
  else return null;
  const year = +key.slice(0, 4);
  let day = +key.slice(4, 7);
  const gender = day > 500 ? 'female' : 'male';
  if (day > 500) day -= 500;
  if (day < 1 || day > 366) return null;
  // NIC day numbers always count 29 February, so read them off a leap year.
  const md = new Date(Date.UTC(2000, 0, day)).toISOString().slice(5, 10);
  const birthDate = md === '02-29' && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1 ? `${year}-02-28` : `${year}-${md}`;
  return { key, birthDate, gender };
}
export function normalisePhone(input: string): string | null {
  const s = input.replace(/[\s()-]/g, '').replace(/^(\+94|0094|94)(?=\d{9}$)/, '0');
  return /^0\d{9}$/.test(s) ? s : null;
}
