class
class Shape {
  +name: string
  +area(): number
}
class Circle
class Square
class Logger {
  +log(message: string)
}
Shape <|-- Circle : extends
Shape <|-- Square
Circle --> Logger : uses
