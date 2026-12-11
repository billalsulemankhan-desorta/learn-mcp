/**
 * Test-only stand-in for `@xmldom/xmldom`.
 *
 * Better Auth's SSO plugin imports it at module load, but the Workers-runtime
 * tests never exercise SAML. The real package is CommonJS with extensionless
 * internal requires, which the inlined Workers test runner cannot resolve on
 * Windows, so the workers Vitest project aliases it to this file. It is never
 * used in the deployed Worker (see vitest.config.ts).
 */
export class DOMParser {}
export class XMLSerializer {}
