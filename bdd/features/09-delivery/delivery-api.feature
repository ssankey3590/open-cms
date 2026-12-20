Feature: The Delivery API
  Websites and apps read published content over plain HTTP at /v1/delivery, with a delivery
  token. They query entries with a small, safe query language, follow references, read
  translations, get files as public links, and revalidate with ETags. Browsers on any site
  may call it.

  Background:
    Given a project "Shop" with members:
      | name        | role  |
      | Olive Owner | owner |
    And the project has a content type "Product" with fields:
      | uid   | name  | type   | required | multiple |
      | title | Title | text   | yes      |          |
      | price | Price | number |          |          |
      | tags  | Tags  | text   |          | yes      |
    And "Olive Owner" has published these "Product" entries to "production":
      """
      [
        { "title": "Mug", "price": 5, "tags": ["kitchen"] },
        { "title": "Lamp", "price": 40, "tags": ["light", "home"] },
        { "title": "Rug", "price": 80 }
      ]
      """
    And "Olive Owner" has created a "Product" entry with:
      """
      { "title": "Unpublished teapot", "price": 25 }
      """
    And a delivery token for the "production" environment

  Scenario: The content model, for code that reads it
    When the website requests "/content-types"
    Then the response contains:
      """
      { "contentTypes": [{ "uid": "product", "title": "Product", "titleField": "title", "version": 1, "schema": [{ "uid": "title" }, { "uid": "price" }, { "uid": "tags" }] }] }
      """
    When the website requests "/content-types/product"
    Then the response contains:
      """
      { "uid": "product", "title": "Product", "schema": [{ "uid": "title", "type": "text" }, { "uid": "price", "type": "number" }, { "uid": "tags", "type": "text", "multiple": true }] }
      """

  Scenario: Listing published entries
    When the website lists the "product" entries with:
      | count | true |
    Then the delivered entries are "Mug, Lamp, Rug" in any order
    And the response contains:
      """
      { "count": 3 }
      """
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response contains:
      """
      { "entry": { "id": "{entry:Mug}", "contentType": "product", "title": "Mug", "version": 1, "locale": "en-us", "fields": { "title": "Mug", "price": 5, "tags": ["kitchen"] } } }
      """

  Scenario Outline: What isn't there is a 404
    When the website requests "<path>"
    Then the request is refused with status 404

    Examples:
      | path                                                   |
      | /content-types/poster/entries                          |
      | /content-types/product/entries/{entry:Unpublished teapot} |
      | /content-types/product/entries/not-an-id               |
      | /nothing-here                                          |

  Scenario Outline: Filtering with where
    When the website lists the "product" entries with:
      | where | <where> |
    Then the delivered entries are "<entries>" in any order

    Examples:
      | where                                                  | entries        |
      | {"price":{"$gt":10}}                                   | Lamp, Rug      |
      | {"price":{"$gte":5,"$lt":40}}                          | Mug            |
      | {"tags":"home"}                                        | Lamp           |
      | {"tags":{"$in":["kitchen","home"]}}                    | Mug, Lamp      |
      | {"title":{"$contains":"UG"}}                           | Mug, Rug       |
      | {"title":{"$startsWith":"la"}}                         | Lamp           |
      | {"title":{"$ne":"Mug"}}                                | Lamp, Rug      |
      | {"tags":{"$exists":false}}                             | Rug            |
      | {"$or":[{"price":{"$lt":10}},{"tags":"light"}]}        | Mug, Lamp      |
      | {"$and":[{"price":{"$gt":1}},{"price":{"$nin":[40]}}]} | Mug, Rug       |
      | {"title":{"$contains":".*"}}                           |                |

  Scenario Outline: Ordering
    When the website lists the "product" entries with:
      | order | <order> |
    Then the delivered entries are "<entries>"

    Examples:
      | order        | entries        |
      | price        | Mug, Lamp, Rug |
      | -price       | Rug, Lamp, Mug |
      | title        | Lamp, Mug, Rug |
      | -title,price | Rug, Mug, Lamp |

  Scenario: Paging through entries
    When the website lists the "product" entries with:
      | order | price |
      | limit | 2     |
      | skip  | 1     |
      | count | true  |
    Then the delivered entries are "Lamp, Rug"
    And the response contains:
      """
      { "count": 3 }
      """
    When the website lists the "product" entries with:
      | limit | 101 |
    Then the request is refused with status 400

  Scenario Outline: Queries the API refuses
    When the website lists the "product" entries with:
      | <parameter> | <value> |
    Then the request is refused with status 400 and code "invalid_query"
    And the error message contains "<message>"

    Examples:
      | parameter | value                          | message                       |
      | where     | {"title":{"$regex":"^M"}}      | Unknown operator              |
      | where     | {"price":{"$where":"1"}}       | Unknown operator              |
      | where     | {"projectId":{"$ne":null}}     | isn't a field path            |
      | where     | {"colour":"red"}               | There's no field              |
      | where     | {"price":{"$gt":"ten"}}        | needs a number                |
      | where     | {"price":{"$contains":"5"}}    | only works on text            |
      | where     | {price:5}                      | `where` must be JSON          |
      | order     | tags                           | it holds a list               |
      | order     | -colour                        | There's no field              |
      | include   | price                          | it isn't a reference          |

  Scenario: Following references with include
    Given the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Name", "type": "text", "required": true },
        { "uid": "manager", "displayName": "Manager", "type": "reference", "refTo": ["person"] }
      ]
      """
    And the project has a content type "Article" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true },
        { "uid": "author", "displayName": "Author", "type": "reference", "refTo": ["person"] },
        { "uid": "reviewers", "displayName": "Reviewers", "type": "reference", "refTo": ["person"], "multiple": true }
      ]
      """
    And "Olive Owner" has published these "Person" entries to "production":
      """
      [{ "title": "Ada" }]
      """
    And "Olive Owner" has published these "Person" entries to "staging":
      """
      [{ "title": "Only on staging" }]
      """
    And "Olive Owner" has published these "Article" entries to "production":
      """
      [{ "title": "Launch", "author": "{entry:Ada}", "reviewers": ["{entry:Ada}", "{entry:Only on staging}"] }]
      """
    When the website requests "/content-types/article/entries/{entry:Launch}"
    Then the response contains:
      """
      { "entry": { "fields": { "author": "{entry:Ada}" } } }
      """
    When the website requests "/content-types/article/entries/{entry:Launch}?include=author,reviewers"
    Then the response contains:
      """
      { "entry": { "fields": {
        "author": { "id": "{entry:Ada}", "contentType": "person", "title": "Ada", "fields": { "title": "Ada" } },
        "reviewers": [{ "title": "Ada" }]
      } } }
      """

  Scenario: Includes follow up to three references
    Given the project has a content type "Person" with schema:
      """
      [
        { "uid": "title", "displayName": "Name", "type": "text", "required": true },
        { "uid": "manager", "displayName": "Manager", "type": "reference", "refTo": ["person"] }
      ]
      """
    And "Olive Owner" has published these "Person" entries to "production":
      """
      [
        { "title": "Dee" },
        { "title": "Cy", "manager": "{entry:Dee}" },
        { "title": "Bo", "manager": "{entry:Cy}" },
        { "title": "Al", "manager": "{entry:Bo}" }
      ]
      """
    When the website requests "/content-types/person/entries/{entry:Al}?include=manager.manager.manager"
    Then the response contains:
      """
      { "entry": { "fields": { "manager": { "title": "Bo", "fields": { "manager": { "title": "Cy", "fields": { "manager": { "title": "Dee" } } } } } } } }
      """
    When the website requests "/content-types/person/entries/{entry:Al}?include=manager.manager.manager.manager"
    Then the request is refused with status 400 and code "invalid_query"
    And the error message contains "Includes can follow at most 3 references"

  Scenario: Reading in a locale, falling back for what isn't translated
    Given the project delivers content in the locales:
      | code  | name            | fallback |
      | en-us | English         |          |
      | fr-fr | French          |          |
      | fr-ca | French (Canada) | fr-fr    |
    And the project has a content type "Poster" with fields:
      | uid     | name    | type | required | localized |
      | title   | Title   | text | yes      | yes       |
      | caption | Caption | text |          | yes       |
    And "Olive Owner" has created a "Poster" entry with:
      """
      { "title": "Sunrise", "caption": "Morning light" }
      """
    And "Olive Owner" has translated the entry "Sunrise" into "fr-fr" with:
      """
      { "title": "Lever du soleil" }
      """
    And the entry "Sunrise" has been published to "production"
    When the website lists the "poster" entries with:
      | locale | fr-CA |
    Then the response contains:
      """
      { "entries": [{ "title": "Sunrise", "locale": "fr-ca", "fields": { "title": "Lever du soleil", "caption": "Morning light" } }] }
      """
    When the website requests "/content-types/poster/entries/{entry:Sunrise}"
    Then the response contains:
      """
      { "entry": { "locale": "en-us", "fields": { "title": "Sunrise" } } }
      """
    When the website requests "/content-types/poster/entries?locale=de-de"
    Then the request is refused with status 400 and code "unknown_locale"

  Scenario: Filtering and ordering by translated fields in a locale
    Given the project delivers content in the locales:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    And the project has a content type "Poster" with fields:
      | uid   | name  | type | required | localized |
      | title | Title | text | yes      | yes       |
    And "Olive Owner" has created a "Poster" entry with:
      """
      { "title": "Apple" }
      """
    And "Olive Owner" has translated the entry "Apple" into "fr-fr" with:
      """
      { "title": "Pomme" }
      """
    And the entry "Apple" has been published to "production"
    And "Olive Owner" has created a "Poster" entry with:
      """
      { "title": "Zebra" }
      """
    And "Olive Owner" has translated the entry "Zebra" into "fr-fr" with:
      """
      { "title": "Abricot" }
      """
    And the entry "Zebra" has been published to "production"
    When the website lists the "poster" entries with:
      | locale | fr-fr |
      | order  | title |
    Then the delivered entries are "Zebra, Apple"
    When the website lists the "poster" entries with:
      | locale | fr-fr                          |
      | where  | {"title":{"$startsWith":"Pom"}} |
    Then the delivered entries are "Apple"

  Scenario: The project's locales
    Given the project delivers content in the locales:
      | code  | name    | fallback |
      | en-us | English |          |
      | fr-fr | French  |          |
    When the website requests "/locales"
    Then the response contains:
      """
      { "defaultLocale": "en-us", "locales": [{ "code": "en-us", "name": "English" }, { "code": "fr-fr", "name": "French" }] }
      """

  Scenario: Files and images come as public links
    Given "Olive Owner" has uploaded a 8×6 picture "poster.png"
    And the project has a content type "Banner" with fields:
      | uid   | name  | type  | required |
      | title | Title | text  | yes      |
      | image | Image | asset |          |
    And "Olive Owner" has published these "Banner" entries to "production":
      """
      [{ "title": "Spring sale", "image": "{var:poster.png}" }]
      """
    When the website requests "/content-types/banner/entries/{entry:Spring sale}"
    Then the response contains:
      """
      { "entry": { "fields": { "image": { "id": "{var:poster.png}", "filename": "poster.png", "contentType": "image/png", "kind": "image", "width": 8, "height": 6 } } } }
      """
    And the response's "entry.fields.image.url" is a public link to an "image/png" file

  Scenario: Diagrams come with a picture
    Given the project has a content type "Process" with fields:
      | uid   | name  | type    | required |
      | title | Title | text    | yes      |
      | flow  | Flow  | diagram |          |
    And "Olive Owner" has published these "Process" entries to "production":
      """
      [{ "title": "Returns", "flow": { "xml": "<mxfile><diagram id=\"d\"><mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel></diagram></mxfile>" } }]
      """
    When the website requests "/content-types/process/entries/{entry:Returns}"
    Then the response contains:
      """
      { "entry": { "fields": { "flow": {
        "xml": "<mxfile><diagram id=\"d\"><mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel></diagram></mxfile>",
        "image": { "width": 120, "height": 80 }
      } } } }
      """
    And the response's "entry.fields.flow.image.url" is a public link to an "image/png" file

  Scenario: Unchanged responses are revalidated with ETags
    When the website requests "/content-types/product/entries/{entry:Mug}"
    Then the response has an ETag
    And the response has the header "Cache-Control" containing "no-cache"
    And the response has the header "Vary" containing "Authorization"
    When the website requests "/content-types/product/entries/{entry:Mug}" again with the ETag it got
    Then the request succeeds with status 304
    When "Olive Owner" saves the entry "Mug" with:
      """
      { "title": "Mug", "price": 6 }
      """
    And "Olive Owner" publishes the entry "Mug" to "production"
    And the website requests "/content-types/product/entries/{entry:Mug}" again with the ETag it got
    Then the request succeeds with status 200

  Scenario: Browsers on any site may call the API
    When a page on "https://shop.example.com" requests "/content-types/product/entries"
    Then the response has the header "Access-Control-Allow-Origin" containing "*"
    And the response has the header "Access-Control-Expose-Headers" containing "ETag"
    When a browser on "https://shop.example.com" asks whether it may send GET "/content-types/product/entries" with a token
    Then the request succeeds with status 204
    And the response has the header "Access-Control-Allow-Origin" containing "*"
    And the response has the header "Access-Control-Allow-Headers" containing "Authorization"

  Scenario: Each token is limited in how often it may call
    Given the Delivery API allows 3 requests a minute per token
    And a delivery token "Other site" for the "production" environment
    When the website requests "/content-types" 3 times
    Then every one of those requests succeeded
    When the website requests "/content-types"
    Then the request is refused with status 429
    And the website is told to retry within a minute
    And the response has the header "X-RateLimit-Remaining" containing "0"
    When the website using "Other site" requests "/content-types"
    Then the request succeeds

  Scenario: Rendering the published version as a document
    Given "Olive Owner" saves the entry "Mug" with:
      """
      { "title": "Mug with a new draft title", "price": 5 }
      """
    When the website sends POST "/content-types/product/entries/{entry:Mug}/render" to the Delivery API with:
      """
      { "format": "pdf" }
      """
    Then the request succeeds with status 202
    And the response contains:
      """
      { "render": { "status": "queued", "format": "pdf" } }
      """
    And the response's "render.statusUrl" is remembered as "render status"
    When the job worker runs
    And the website follows the link "{var:render status}"
    Then the response contains:
      """
      { "render": { "status": "done", "format": "pdf" } }
      """
    And the response's "render.fileUrl" is remembered as "render file"
    When the website follows the link "{var:render file}"
    Then the delivered file is a "application/pdf" file mentioning "Mug" and not "new draft title"

  Scenario: Rendering the published version as Markdown
    When the website sends POST "/content-types/product/entries/{entry:Mug}/render" to the Delivery API with:
      """
      { "format": "md" }
      """
    Then the request succeeds with status 202
    And the response's "render.statusUrl" is remembered as "render status"
    When the job worker runs
    And the website follows the link "{var:render status}"
    Then the response contains:
      """
      { "render": { "status": "done", "format": "md", "filename": "Mug - Default.md" } }
      """
    And the response's "render.fileUrl" is remembered as "render file"
    When the website follows the link "{var:render file}"
    Then the response has the header "Content-Type" containing "text/markdown"

  Scenario: A render is only visible to the token that asked for it
    Given a delivery token "Other site" for the "production" environment
    When the website sends POST "/content-types/product/entries/{entry:Mug}/render" to the Delivery API with:
      """
      { "format": "pdf" }
      """
    And the response's "render.id" is remembered as "render"
    And the website using "Other site" requests "/renders/{var:render}"
    Then the request is refused with status 404

  Scenario: Unpublished entries can't be rendered
    When the website sends POST "/content-types/product/entries/{entry:Unpublished teapot}/render" to the Delivery API with:
      """
      { "format": "pdf" }
      """
    Then the request is refused with status 404
