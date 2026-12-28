import type { Book } from "./model";
export function sample(): Book[] {
  const rows: [string, string, Book["availability"], Book["stage"], number][] =
    [
      ["The Moonlight Map", "Jamie Alder", "available", "pending", 999],
      ["Field Notes for Explorers", "Eleanor Bay", "missing", "pending", 599],
      ["Otter on the Run", "Finn Parker", "waitlist", "pending", 849],
      ["Cloud Station", "Mira Reid", "available", "pending", 699],
      ["Birds of Willow Hill", "Molly West", "waitlist", "watch", 1099],
      ["Beyond the Pines", "Robin Brooks", "available", "borrowed", 899],
      ["Starling and the Sea", "Ruth Taylor", "available", "finished", 1299],
    ];
  return rows.map(([title, author, availability, stage, cents], n) => {
    const requested = new Date(
      Date.now() - (n * 19 + 1) * 3600000,
    ).toISOString();
    return {
      title,
      author,
      availability,
      stage,
      cents,
      id: "sample" + n,
      child: n % 3 === 1 ? "Sam" : "Alex",
      requested,
      checked: new Date().toISOString(),
      media: null,
      cover: null,
      revision: 0,
      loan: n >= 5 ? requested : null,
    };
  });
}
