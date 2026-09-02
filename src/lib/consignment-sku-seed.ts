/* The model list, as the owner wrote it.
 *
 * Source: the "model standardization" sheet,
 * https://docs.google.com/spreadsheets/d/1ctUC7ro4kxuO0hMBddqtFCN5ZikJ3971C9pU8vHZB6k
 * read on 2 Sep 2026. Categories and row order are his, and the app draws them
 * in this order so the screen and the sheet read the same way down the page.
 *
 * **Seeded only into an empty table.** Once anybody has edited the list in the
 * app, the app is the list and this file is only how it started. That is why
 * there is no update pass here: a seed that kept overwriting would undo the
 * owner the moment he renamed anything.
 *
 * Product wording is verbatim apart from collapsed double spaces. It is
 * display-only text and nothing in the app matches on it, so the tempting tidy
 * of "Delonghi" to "DeLonghi" would be changing his words for no gain. Rename
 * any of it on the Model list screen; links point at the row, never at the
 * text.
 *
 * **The "Units provided" column on the sheet is deliberately not stored.** That
 * figure is what Consignment -> By model computes from confirmed links, and a
 * stored copy would be a second number for one fact that nothing keeps in step.
 * The screen already says how many lines it has counted and how many are still
 * unlinked, which is the honest version of the same information.
 */

export type SeedSku = {
  sku: string;
  product: string;
  category: string;
  notes?: string;
};

export const CONSIGNMENT_SKU_SEED: SeedSku[] = [
  { sku: "ENV120C", product: "Nespresso Vertuo Next (Chrome)", category: "VERTUO" },
  { sku: "ENV120GY", product: "Nespresso Vertuo Next (Grey)", category: "VERTUO" },
  { sku: "ENV120B", product: "Nespresso Vertuo Next (Black / Rose Gold)", category: "VERTUO" },
  { sku: "ENV120WG", product: "Nespresso Vertuo Next (white gold)", category: "VERTUO" },
  { sku: "ENV92B", product: "Nespresso Vertuo Pop (Liquorice Black)", category: "VERTUO" },
  { sku: "ENV92A", product: "Nespresso Vertuo Pop (Pacific Blue)", category: "VERTUO" },
  { sku: "ENV92Y", product: "Nespresso Vertuo Pop (Mango Yellow)", category: "VERTUO" },

  { sku: "EC9255M", product: "DeLonghi La Specialista Arte Evo (metallic)", category: "MANUAL machines" },

  { sku: "EM450M", product: "DeLonghi Linea Classic (metallic)", category: "SMALL" },
  { sku: "EC685M", product: "DeLonghi Dedica Deluxe (metallic)", category: "SMALL" },
  { sku: "EC885M", product: "De'Longhi Dedica Arte (metallic)", category: "SMALL" },
  { sku: "EC890M", product: "DeLonghi Dedica Duo (metallic)", category: "SMALL" },
  { sku: "EN520", product: "De'Longhi Nespresso Lattissima Plus", category: "SMALL" },

  /* Counted in capsules rather than in boxes. A machine goes out one and comes
     back sold one; a pod goes out as a box nobody counted and comes back as a
     10-pack, which is why the link screen asks for units separately from
     whatever number the document happens to print. */
  { sku: "VERTPOD", product: "Nespresso Vertuo Capsule", category: "PODS" },
  { sku: "OLPOD", product: "Nespresso OriginalLine", category: "PODS" },

  {
    sku: "ECAM29084SB",
    product: "DeLonghi Magnifica Evo",
    category: "Super automatic",
    notes:
      "7 Recipes (including Cappuccino, Latte Macchiato, My Latte) auto milk frother",
  },
  { sku: "ECAM29063SB", product: "Delonghi Magnifica evo", category: "Super automatic" },
  {
    sku: "ECAM29043SB",
    product: "Delonghi Magnifica evo",
    category: "Super automatic",
    notes: "6 Recipes (Espresso, Coffee, Long, Americano, Over Ice, Steam) Manual milk frother",
  },
  { sku: "ECAM29034SB", product: "Delonghi Magnifica evo", category: "Super automatic" },

  { sku: "CAM51025MB", product: "DeLonghi TrueBrew (built-in grinder)", category: "Drip" },

  { sku: "D44528DZ", product: "De'Longhi Deep Fryer D44528DZ", category: "other appliances" },
  { sku: "FH2133", product: "DeLonghi Rapid Crisp air fryer 4 qt", category: "other appliances" },
  { sku: "DDX45PE", product: "De'Longhi Humidifier DDX45PE", category: "other appliances" },
  {
    sku: "PAC360LVYN",
    product: "DeLonghi Pinguino Portable Air Conditioner",
    category: "other appliances",
  },
  { sku: "EO24OVEN", product: "De'Longhi Livenza Oven", category: "other appliances" },

  { sku: "KF5650WH", product: "Braun PureFlavor 14-cup drip (white)", category: "braun drip" },
  { sku: "KF5650BK", product: "Braun PureFlavor 14-cup drip (black)", category: "braun drip" },
  { sku: "KF7150", product: "Braun BrewSense drip coffee maker", category: "braun drip" },
  { sku: "KF7000BK", product: "Braun Brew Sense 12-cup drip (black)", category: "braun drip" },
  { sku: "KF6050WH", product: "Braun BrewSense drip coffee maker (white)", category: "braun drip" },
  { sku: "KF7170", product: "Braun BrewSense drip coffee maker", category: "braun drip" },
  { sku: "KF5350", product: "Braun Optibrew", category: "braun drip" },

  { sku: "137069", product: "Nespresso Travel Mug Touch", category: "RANDOM" },
  { sku: "AERO3", product: "nespresso Aeroccino 3 (milk frother)", category: "RANDOM" },
  { sku: "AURGLO", product: "AuraGlow Teeth Whitening", category: "RANDOM" },
  { sku: "GINIF", product: "Gin Infuser Set", category: "RANDOM" },
  { sku: "C920N", product: "Logitech C920n Webcam", category: "RANDOM" },
  { sku: "HS01P", product: "Dyson Airwrap Complete (Fuchsia)", category: "RANDOM" },
  { sku: "THELITE", product: "Theragun Elite", category: "RANDOM" },
  { sku: "G3PRO", product: "Theragun G3Pro", category: "RANDOM" },
  { sku: "G4PRO", product: "Theragun Pro Gen 4", category: "RANDOM" },

  /* **The last three rows of the sheet carry no code.** They are real goods
     that were really provided, so leaving them out would mean those lines can
     never be linked and their units would sit in the "not linked to any model"
     row forever with nothing to move them to.
     The codes below were assigned here, not by the owner, and each says so.
     Renaming one on the Model list screen is safe at any time: every link
     points at the row, never at its text. */
  {
    sku: "BACKBONE1",
    product: "Backbone One (USB-C, Android)",
    category: "RANDOM",
    notes: "Code assigned by the app. The sheet left this row without one.",
  },
  {
    sku: "YETIXWOW",
    product: "Blue Yeti X World of Warcraft Edition",
    category: "RANDOM",
    notes: "Code assigned by the app. The sheet left this row without one.",
  },
  {
    sku: "GLOVES",
    product: "Case of Gloves",
    category: "RANDOM",
    notes: "Code assigned by the app. The sheet left this row without one.",
  },
];
