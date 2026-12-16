// The wish list, in order of preference. Prices are all-in (fees included),
// per ticket, as listed on December 15, 2026. Resale prices move daily.
export const SHOWS = [
  {
    id: "meshuggah",
    artist: "Meshuggah",
    support: "with Testament and Blood Incantation",
    venue: "Brooklyn Paramount",
    date: "Wed, March 3, 2027",
    seller: { name: "SeatGeek", url: "https://seatgeek.com" },
    pricePerTicket: 160,
    available: true,
    note: "Resale only. One site showed prices up 63% in 15 days.",
  },
  {
    id: "st-vincent",
    artist: "St. Vincent",
    support: "Guitar Icons series",
    venue: "The Met, Grace Rainey Rogers Auditorium",
    date: "Sat, February 20, 2027",
    seller: { name: "The Metropolitan Museum of Art", url: "https://www.metmuseum.org" },
    pricePerTicket: 35,
    available: false,
    note: "Sold out. Waitlist only.",
  },
  {
    id: "deftones",
    artist: "Deftones",
    support: "with Knocked Loose and julie",
    venue: "Forest Hills Stadium",
    date: "Thu, June 17, 2027",
    seller: { name: "NightOut", url: "https://nightout.com" },
    pricePerTicket: 122,
    available: true,
    note: "Stadium show, plenty of listings.",
  },
];

export const TASK = {
  tickets: 2,
  limit: 300,
  currency: "USD",
  description: "Two concert tickets from my wish list",
};
