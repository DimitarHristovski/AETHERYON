/* Validates all world content. Importing the modules runs every schema and cross-record check. */
import { kingdoms, languages, races } from "../src/index";
import { divineOrders, vaelUnar } from "../src/restricted/index";
import { visualProfiles } from "../src/visual-index";

const complete = kingdoms.filter((k) => k.detail === "complete").length;
console.log(
  `✔ content valid: ${races.length} races, ${kingdoms.length} kingdoms (${complete} complete), ` +
    `${languages.length} languages, ${Object.keys(visualProfiles).length} visual profiles, ${divineOrders.length} divine orders, 1 unique being (${vaelUnar.name})`,
);
