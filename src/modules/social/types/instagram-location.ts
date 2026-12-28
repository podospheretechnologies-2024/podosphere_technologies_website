/** The place that the posts of a channel can have: the address of its own Facebook Page. */
export interface InstagramLocation {
  /** Id of the Page. */
  id: string;
  name: string;
  /** "MI Road, Jaipur", as far as the Page says it. */
  address: string | null;
}

/** Null when the Page has no address, or the channel does not know its Page. */
export interface InstagramLocationResponse {
  location: InstagramLocation | null;
}
