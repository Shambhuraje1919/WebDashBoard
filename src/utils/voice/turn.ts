// Which request of the owner this is: each time the owner starts speaking again it goes up by one.
// Lets a tool tell "the answer to my question" (the very next request) from a new request later on.
let n = 0;
export const turnNo = () => n;
export const nextTurnNo = () => { n++; };
