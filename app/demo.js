// All places, dates and notes in this file are fictional preview material.
// This module is never used to populate a real account.
export function initialDemo() {
  const cafes = [
    {
      id: 'cafe-marlow', name: 'Café Marlow', usual: true,
      detail: 'A sunny window table and plenty of room for a laptop.',
      hours: { mon: '07:00', tue: '07:00', wed: '07:00', thu: '07:00', fri: '07:00', sat: '08:00', sun: '08:00' },
    },
    {
      id: 'little-linden', name: 'Little Linden', usual: false,
      detail: 'The back corner is quiet.',
      hours: { mon: '07:30', tue: '07:30', wed: '07:30', thu: '07:30', fri: '07:30' },
    },
    {
      id: 'sunday-paper', name: 'The Sunday Paper', usual: false,
      detail: 'A long communal table by the front window.',
      hours: { sat: '08:30', sun: '08:30' },
    },
  ].map(cafe => ({ ...cafe, mapsUrl: 'https://maps.apple.com/?q=West%20Village%2C%20New%20York' }));
  return {
    cafes, plans: [],
    visits: [
      { id: 'marlow-morning', date: '2026-11-21', cafeId: 'cafe-marlow', place: 'Café Marlow', featured: true, planId: null, notes: { runner: 'You found the sunny table. I found my way back.' } },
      { id: 'linden-morning', date: '2026-11-14', cafeId: 'little-linden', place: 'Little Linden', featured: false, planId: null, notes: {} },
      { id: 'village-walk', date: '2026-11-07', cafeId: null, place: 'A walk around the Village', featured: false, planId: null, notes: { runner: 'The café was closed, so we took the long way.' } },
    ],
  };
}
