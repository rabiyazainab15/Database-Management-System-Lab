CREATE DATABASE Ecommerce;
USE Ecommerce;

CREATE TABLE Users (
    id INT PRIMARY KEY AUTO_INCREMENT,
    username VARCHAR(50) NOT NULL,
    email VARCHAR(100) NOT NULL,
    password VARCHAR(255) NOT NULL
);


INSERT INTO Users (username, email, password) VALUES
('ali_khan', 'ali@gmail.com', 'pass123'),
('sara_ahmed', 'sara@gmail.com', 'pass456'),
('usman_malik', 'usman@gmail.com', 'pass789'),
('ayesha_iqbal', 'ayesha@gmail.com', 'pass321'),
('bilal_raza', 'bilal@gmail.com', 'pass654');

CREATE TABLE Products (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    price DECIMAL(10, 2) NOT NULL
);
INSERT INTO Products (name, description, price) VALUES
('Wireless Mouse', 'Ergonomic optical wireless mouse', 25.50),
('Mechanical Keyboard', 'RGB backlit gaming keyboard', 75.00),
('Gaming Headset', 'Surround sound headset with mic', 45.00),
('LED Monitor', '24-inch Full HD IPS monitor', 150.00),
('USB-C Hub', 'Multiport adapter with HDMI and USB 3.0', 30.00);

CREATE TABLE Orders (
    id INT PRIMARY KEY AUTO_INCREMENT,
    userid INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    total_price DECIMAL(10, 2) NOT NULL,
    FOREIGN KEY (userid) REFERENCES Users(id)
);


INSERT INTO Orders (userid, total_price) VALUES
(1, 100.50),
(2, 150.00),
(1, 45.00),
(3, 75.00),
(4, 30.00);
CREATE TABLE OrderItems (
    id INT PRIMARY KEY AUTO_INCREMENT,
    order_id INT,
    product_id INT,
    quantity INT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES Orders(id),
    FOREIGN KEY (product_id) REFERENCES Products(id)
);

INSERT INTO OrderItems (order_id, product_id, quantity) VALUES
(1, 1, 2),
(2, 4, 1), 
(3, 3, 1), 
(4, 2, 1),
(5, 5, 1); 
