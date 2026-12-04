Feature: TypeScript types
  OpenCMS generates TypeScript types that describe exactly what the Delivery API returns
  for the project's content types, so a website's code knows every field. Websites fetch
  them in their build with a delivery token; people in the project download them from the
  Delivery tab.

  Background:
    Given a project "Shop" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Sam Subscriber | subscriber |
    And the project delivers content in the locales:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And "Olive Owner" sends POST "/api/projects/{project}/global-fields" with:
      """
      { "title": "Address", "schema": [{ "uid": "city", "displayName": "City", "type": "text", "required": true }] }
      """
    And the project has a content type "Person" with fields:
      | uid   | name | type | required |
      | title | Name | text | yes      |
    And the project has a content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "localized": true },
        { "uid": "summary", "displayName": "Summary", "type": "multiline", "helpText": "Shown in lists" },
        { "uid": "rating", "displayName": "Rating", "type": "number" },
        { "uid": "featured", "displayName": "Featured", "type": "boolean" },
        { "uid": "state", "displayName": "State", "type": "select", "required": true, "options": { "choices": [{ "value": "live", "label": "Live" }, { "value": "old", "label": "Old" }] } },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["person"] },
        { "uid": "related", "displayName": "Related", "type": "reference", "refTo": ["article", "person"], "multiple": true },
        { "uid": "hero", "displayName": "Hero", "type": "asset", "options": { "kind": "image" } },
        { "uid": "files", "displayName": "Files", "type": "asset", "multiple": true },
        { "uid": "body", "displayName": "Body", "type": "rich_text" },
        { "uid": "address", "displayName": "Address", "type": "global_field", "globalFieldUid": "address" },
        { "uid": "contacts", "displayName": "Contacts", "type": "group", "multiple": true, "fields": [{ "uid": "email", "displayName": "Email", "type": "text", "required": true }] },
        { "uid": "sections", "displayName": "Sections", "type": "blocks", "blocks": [
          { "uid": "quote", "displayName": "Quote", "type": "group", "fields": [{ "uid": "text", "displayName": "Text", "type": "multiline", "required": true }] }
        ] }
      ]
      """
    And a delivery token for the "production" environment

  Scenario: A website fetches the types with its delivery token
    When the website downloads its TypeScript types
    Then the types file contains:
      """
      // Delivery API types for "Shop"
      """
    And the types file has the lines:
      """
      export type ArticleEntry = Entry<'article', ArticleFields>;
      export type PersonEntry = Entry<'person', PersonFields>;
      export interface ArticleFields {
      export interface PersonFields {
      export type Locale = 'en-us' | 'fr-fr';
      """

  Scenario: Each field has the shape the Delivery API returns
    When the website downloads its TypeScript types
    Then the types file has the lines:
      """
      title: string;
      summary?: string | null;
      rating?: number | null;
      featured?: boolean;
      state: 'live' | 'old';
      author?: Reference<PersonEntry> | null;
      related?: Reference<ArticleEntry | PersonEntry>[];
      hero: Asset | null;
      files: Asset[];
      body?: RichText | null;
      address?: Address;
      _block: 'quote';
      """
    And the types file has the lines:
      """
      /** Summary: Shown in lists */
      """

  Scenario: Global fields get a type of their own
    When the website downloads its TypeScript types
    Then the types file contains:
      """
      export interface Address {
        /** City */
        city: string;
      }
      """

  Scenario: The types follow the content model
    Given "Olive Owner" sends PUT "/api/projects/{project}/content-types/person" with:
      """
      { "title": "Person", "titleField": "title", "version": 1, "schema": [
        { "uid": "title", "displayName": "Name", "type": "text", "required": true },
        { "uid": "nickname", "displayName": "Nickname", "type": "text" }
      ] }
      """
    When the website downloads its TypeScript types
    Then the types file has the lines:
      """
      nickname?: string | null;
      """

  Scenario: People in the project download them as a file
    When "Sam Subscriber" downloads the project's TypeScript types
    Then the response has the header "Content-Disposition" containing "attachment; filename=\"shop-types.ts\""
    And the types file has the lines:
      """
      export type ArticleEntry = Entry<'article', ArticleFields>;
      """

  Scenario: Fetching the types needs a delivery token or a place in the project
    Given a user "Nick Outsider"
    When an anonymous visitor sends GET "/v1/delivery/types"
    Then the request is refused with status 401
    When "Nick Outsider" downloads the project's TypeScript types
    Then the request is refused with status 404
