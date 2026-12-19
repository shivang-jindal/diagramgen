sequence
User -> API: POST /orders
API -> DB: insert order
DB --> API: order id
API -> User: 201 created
API -> API: audit log
