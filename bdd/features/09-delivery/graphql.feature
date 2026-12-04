Feature: GraphQL
  The same published content is available through GraphQL at /v1/delivery/graphql, with the
  same delivery tokens. The schema follows the project's content model: each content type
  has a root field for one entry and one for a list, with typed filters and ordering.
  Only queries are answered, within limits on depth and size.

  Background:
    Given a project "Shop" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project delivers content in the locales:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And the project has a content type "Maker" with fields:
      | uid   | name | type | required | localized |
      | title | Name | text | yes      | yes       |
    And the project has a content type "Product" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true, "localized": true },
        { "uid": "price", "displayName": "Price", "type": "number" },
        { "uid": "maker", "displayName": "Maker", "type": "reference", "refTo": ["maker"] },
        { "uid": "related", "displayName": "Related", "type": "reference", "refTo": ["product"], "multiple": true },
        { "uid": "specs", "displayName": "Specs", "type": "group", "fields": [{ "uid": "weight", "displayName": "Weight", "type": "number" }] }
      ]
      """
    And "Olive Owner" has published these "Maker" entries to "production":
      """
      [{ "title": "Potter" }]
      """
    And "Olive Owner" has published these "Product" entries to "production":
      """
      [
        { "title": "Mug", "price": 5, "maker": "{entry:Potter}", "specs": { "weight": 1 } },
        { "title": "Lamp", "price": 30, "maker": "{entry:Potter}", "specs": { "weight": 2 } },
        { "title": "Rug", "price": 80, "specs": { "weight": 9 } }
      ]
      """
    And a delivery token for the "production" environment

  Scenario: Listing entries, with linked entries resolved
    When the website sends the GraphQL query:
      """
      { productList(order: [{ field: title }]) { total items { id title fields { title price maker { title fields { title } } specs { weight } } } } }
      """
    Then the GraphQL data contains:
      """
      { "productList": { "total": 3, "items": [
        { "id": "{entry:Lamp}", "title": "Lamp", "fields": { "title": "Lamp", "price": 30, "maker": { "title": "Potter", "fields": { "title": "Potter" } }, "specs": { "weight": 2 } } },
        { "id": "{entry:Mug}", "title": "Mug", "fields": { "title": "Mug", "price": 5, "maker": { "title": "Potter", "fields": { "title": "Potter" } }, "specs": { "weight": 1 } } },
        { "id": "{entry:Rug}", "title": "Rug", "fields": { "title": "Rug", "price": 80, "maker": null, "specs": { "weight": 9 } } }
      ] } }
      """

  Scenario: One entry by its id
    When the website sends the GraphQL query with the variables '{ "id": "{entry:Mug}" }':
      """
      query ($id: ID!) { product(id: $id) { title fields { price } } missing: product(id: "000000000000000000000000") { title } }
      """
    Then the GraphQL data contains:
      """
      { "product": { "title": "Mug", "fields": { "price": 5 } }, "missing": null }
      """

  Scenario Outline: Typed filters, ordering and paging
    When the website sends the GraphQL query:
      """
      { productList<arguments> { total items { title } } }
      """
    Then the GraphQL data contains:
      """
      { "productList": { "total": <total>, "items": <items> } }
      """

    Examples:
      | arguments                                                                                         | total | items                                          |
      | (where: { price: { gte: 10 } }, order: [{ field: price }])                                        | 2     | [{ "title": "Lamp" }, { "title": "Rug" }]      |
      | (where: { specs: { weight: { lt: 2 } } })                                                         | 1     | [{ "title": "Mug" }]                           |
      | (where: { OR: [{ title: { contains: "UG" } }, { price: { eq: 30 } }] }, order: [{ field: title, direction: DESC }]) | 3 | [{ "title": "Rug" }, { "title": "Mug" }, { "title": "Lamp" }] |
      | (where: { maker: { exists: false } })                                                             | 1     | [{ "title": "Rug" }]                           |
      | (order: [{ field: specs_weight, direction: DESC }], limit: 1, skip: 1)                            | 3     | [{ "title": "Lamp" }]                          |

  Scenario: Filters follow the same rules as the REST API
    When the website sends the GraphQL query:
      """
      { productList(where: { price: {} }) { total } }
      """
    Then the GraphQL answer has the error 'Give "price" a value or an operator'
    And the GraphQL error is marked as the website's mistake
    When the website sends the GraphQL query:
      """
      { productList(limit: 500) { total } }
      """
    Then the GraphQL answer has the error "limit must be 1 to 100"
    When the website sends the GraphQL query:
      """
      { productList(where: { price: { gte: "ten" } }) { total } }
      """
    Then the request is refused with status 400

  Scenario: Reading in a locale, with linked entries in the same locale
    Given "Olive Owner" has translated the entry "Potter" into "fr-fr" with:
      """
      { "title": "Potier" }
      """
    And the entry "Potter" has been published to "production"
    And "Olive Owner" has translated the entry "Mug" into "fr-fr" with:
      """
      { "title": "Tasse" }
      """
    And the entry "Mug" has been published to "production"
    When the website sends the GraphQL query:
      """
      { product(id: "{entry:Mug}", locale: "fr-FR") { locale fields { title price maker { fields { title } } } } locales { code } defaultLocale }
      """
    Then the GraphQL data contains:
      """
      {
        "product": { "locale": "fr-fr", "fields": { "title": "Tasse", "price": 5, "maker": { "fields": { "title": "Potier" } } } },
        "locales": [{ "code": "en-us" }, { "code": "fr-fr" }],
        "defaultLocale": "en-us"
      }
      """
    When the website sends the GraphQL query:
      """
      { productList(locale: "de-de") { total } }
      """
    Then the GraphQL answer has the error 'This project has no locale "de-de"'
    And the GraphQL error is marked as the website's mistake

  Scenario: Only what is published in the token's environment
    Given "Olive Owner" has created a "Maker" entry titled "Unpublished maker"
    And "Olive Owner" has published these "Product" entries to "production":
      """
      [{ "title": "Vase", "maker": "{entry:Unpublished maker}", "related": ["{entry:Mug}"] }]
      """
    And a delivery token "Staging site" for the "staging" environment
    When the website sends the GraphQL query:
      """
      { product(id: "{entry:Vase}") { fields { maker { title } related { title } } } }
      """
    Then the GraphQL data contains:
      """
      { "product": { "fields": { "maker": null, "related": [{ "title": "Mug" }] } } }
      """
    When the website using "Staging site" sends the GraphQL query:
      """
      { productList { total } }
      """
    Then the GraphQL data contains:
      """
      { "productList": { "total": 0 } }
      """

  Scenario: The schema follows the content model as it changes
    When the website sends the GraphQL query:
      """
      { makerList { items { fields { country } } } }
      """
    Then the request is refused with status 400
    And the GraphQL answer has an error mentioning "country"
    When "Olive Owner" sends PUT "/api/projects/{project}/content-types/maker" with:
      """
      { "title": "Maker", "titleField": "title", "version": 1, "schema": [
        { "uid": "title", "displayName": "Name", "type": "text", "required": true, "localized": true },
        { "uid": "country", "displayName": "Country", "type": "text" }
      ] }
      """
    Then the request succeeds
    When the website sends the GraphQL query:
      """
      { makerList { items { fields { title country } } } }
      """
    Then the GraphQL data contains:
      """
      { "makerList": { "items": [{ "fields": { "title": "Potter", "country": null } }] } }
      """

  Scenario: GraphQL tools can explore the schema
    When the website sends the GraphQL query:
      """
      { __schema { types { name } } }
      """
    Then the request succeeds
    And the GraphQL schema has the types "ProductEntry, ProductFields, ProductWhere, MakerEntry, Entry, Asset"

  Scenario: Only queries are answered
    When the website sends the GraphQL query:
      """
      mutation { deleteEverything }
      """
    Then the request is refused with status 400
    And the GraphQL answer has the error "The Delivery API only answers queries"

  Scenario: Queries that aren't GraphQL
    When the website sends the GraphQL query:
      """
      { productList { total
      """
    Then the request is refused with status 400
    And the GraphQL answer has an error mentioning "Syntax Error"

  Scenario Outline: Limits on the size of a query
    When the website sends a GraphQL query <query>
    Then the request <outcome>

    Examples:
      | query                                      | outcome                    |
      | following related products 6 links deep    | succeeds                   |
      | following related products 7 links deep    | is refused with status 400 |
      | asking for 20 root fields                  | succeeds                   |
      | asking for 21 root fields                  | is refused with status 400 |
      | selecting 1000 fields                      | succeeds                   |
      | selecting 1001 fields                      | is refused with status 400 |

  Scenario Outline: What a query over the limits is told
    When the website sends a GraphQL query <query>
    Then the GraphQL answer has the error "<message>"

    Examples:
      | query                                   | message                                      |
      | following related products 7 links deep | A query can be at most 15 levels deep        |
      | asking for 21 root fields               | A query can ask for at most 20 root fields   |
      | selecting 1001 fields                   | A query can select at most 1000 fields       |

  Scenario: Unexpected failures aren't described to the website
    Given reading published entries fails with the internal error "connection to mongo-7 lost"
    When the website sends the GraphQL query:
      """
      { productList { total } }
      """
    Then the GraphQL answer has the error "Internal server error"
    And the GraphQL answer doesn't mention "mongo-7"

  Scenario: A delivery token is needed
    When someone without a token sends the GraphQL query:
      """
      { locales { code } }
      """
    Then the request is refused with status 401
