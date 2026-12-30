// First names for new employees, from many places. Short enough for a name plate.

const NAMES = `
Ada Adil Aiko Aino Akira Alba Alma Amara Amir Anders Anika Anouk Anton Anya Aria Arlo Arturo Asha Asta Astrid
Ayla Aziz Bao Bashir Bea Benji Bianca Bilal Birgit Bjorn Bodhi Bruno Caio Callum Camila Carmen Cassius Celine Chidi Chloe
Ciara Cleo Cosmo Cyrus Dalia Dante Daria Davide Dev Diego Dilara Dina Djuna Dmitri Ebba Eero Efe Eilidh Elio Elif
Emeka Emil Enzo Esme Esra Etta Ezra Fabio Farah Faye Felix Femi Fenna Finn Fiona Flora Freya Gabor Gaia Gia
Gideon Greta Gus Hadi Hana Hanno Haruki Hazel Hedda Hugo Ibrahim Ida Idris Iker Ilse Imani Imran Indira Ines Ingrid
Iris Ismael Ivo Jada Jalen Jamila Jasper Javier Jin Joao Jonas Joon Juno Kaia Kamal Karim Katya Keiko Kenji Khadija
Kiara Kira Kofi Kwame Laila Lars Laszlo Leif Leila Leo Levi Liang Linnea Livia Luca Lucia Ludo Luna Lupe Maeve
Magnus Maia Malik Manu Marek Marisol Mateo Matilda Maya Mehmet Mei Milan Milo Minh Miriam Moses Nadia Naomi Nia Nico
Nikhil Nils Noor Nova Ola Oleg Olive Omar Ondine Orla Oscar Otis Otto Pablo Paloma Pavel Pearl Petra Pia Pilar
Priya Quinn Rafael Rafi Rahul Ramona Rania Ravi Remy Ren Rhea Rio Rohan Roman Rosa Rowan Ruben Rumi Runa Ruth
Sadie Saga Sakura Salma Samir Sanjay Santiago Saoirse Selim Selma Seo Shira Signe Simone Sipho Siri Sofia Soren Stellan Sunniva
Suri Sven Tadeo Taiwo Talia Tamar Tariq Tess Thandi Thea Tiago Tilda Toma Tova Tuan Uma Umar Una Vera Viggo
Vikram Viola Wanda Wei Willa Wren Xavi Ximena Yael Yara Yasmin Yosef Yuki Yuna Yusuf Zahra Zane Zara Zeno Ziggy
Zola Zora`.trim().split(/\s+/);

/** A name nobody in `used` has. */
export function randomName(used = [], rng = Math.random) {
  const taken = new Set(used.map((n) => n.toLowerCase()));
  const free = NAMES.filter((n) => !taken.has(n.toLowerCase()));
  return free.length ? free[Math.floor(rng() * free.length)] : "";
}
