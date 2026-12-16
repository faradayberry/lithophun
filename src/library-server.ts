// LB-02, LB-60, LB-64, LB-69: where Send to the library sends a submission
// file. Both sites have the library's server part, at their own address, and
// their page sends the file there, falling back to the file and the email. The
// source release has no server part: its snapshot holds null here, and its page
// then sends nothing anywhere, and makes the file for the visitor to send by
// email (Make submission file). tools/site-files.mjs reads this in the built
// module, for the note's last paragraph (LB-01).

/** Where Send to the library sends a submission file, on the site the page came from; null where there is no server part. Set here alone. */
export const LIBRARY_SERVER: string | null = null;
