CREATE DATABASE StoreDB;
USE StoreDB;
CREATE TABLE Product (
 productID INT PRIMARY KEY,
 productName VARCHAR(50),
 category VARCHAR(50),
 price INT, 
 quantity INT
 );
 INSERT INTO  Product (productID, productName, category, price, quantity)
 VALUES
 (101, 'Laptop', 'Electronics', 85000, 20),
 (102, 'Mobile ', 'Electronics', 50000, 13),
 (103, 'KeyBoard', 'Electronics', 10000, 12),
 (104, 'HeadPhone', 'Electronics', 35000, 15),
 (105, 'T Shirt', 'Clothing', 2500, 30),
 (106, 'Shoes', 'Clothing', 7000, 18),
 (107, 'Backpack', 'Accessories', 4500, 22),
 (108, 'Laptop', 'Electronics',12000, 25);
 SELECT * FROM Product;
 SELECT  productName, category,  price FROM Product; 
 SELECT * FROM Product
 WHERE price > 5000;
 SELECT * FROM Product
 WHERE category = 'Electronics';
 SELECT * FROM Product
 ORDER BY price ASC;
 