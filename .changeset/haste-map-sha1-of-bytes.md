---
jest-haste-map: patch
---

Compute the SHA-1 of a file from its bytes in every case. For a file that was also read for its dependencies or its package name, the hash was of the text decoded as UTF-8, which differs from the hash of the file when the file is not valid UTF-8.
