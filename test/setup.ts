import { builtinLines, useLines } from "../src/i18n/i18n.js";

// Most tests read CamelBot's Turkish lines (the owner's channel); a test that wants another language sets it.
useLines(builtinLines("tr"));
