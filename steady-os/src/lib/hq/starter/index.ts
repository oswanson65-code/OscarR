import { ANSWERS, SALES_SOPS, SCRIPTS } from "./sales";
import { COMPANY, OPERATIONS } from "./operations";
import { HIRING, ROLE_GUIDES } from "./people";
import { LAUNCH } from "./launch";
import { PRODUCTS } from "./products";
import { TRAINING } from "./training";

/** The first version of the company library. The owner adds it once, and every document waits for approval. */
export const STARTER = [...COMPANY, ...PRODUCTS, ...ANSWERS, ...SCRIPTS, ...SALES_SOPS, ...OPERATIONS, ...HIRING, ...ROLE_GUIDES, ...LAUNCH, ...TRAINING];
