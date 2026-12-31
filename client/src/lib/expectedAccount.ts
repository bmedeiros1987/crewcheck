/** The shared cookie can change after confirmDeletionOwner. The server refuses to delete unless its session is this account. */
export const expectedAccountHeader = (email: string, generation: string) => ({ 'x-crewcheck-expected-account': encodeURIComponent(email), 'x-crewcheck-expected-generation': encodeURIComponent(generation) });
