CREATE DATABASE College;
USE College;
CREATE TABLE Department (
DeptID INT PRIMARY KEY,
DeptName VARCHAR(50) NOT NULL,
Address VARCHAR(50) NOT NULL
);
CREATE TABLE Students (
StdID INT PRIMARY KEY,
StdName VARCHAR(50) NOT NULL,
StdAddress VARCHAR(50) NOT NULL,
DeptID INT,
FOREIGN KEY (DeptID) References Department(DeptID)
);
SHOW TABLES;
DESC Department;
DESC Students;
INSERT INTO Department (DeptID, DeptName, Address)
VALUES
(1, 'Software Engineering', 'Islamabad'),
(2, 'Computer Science', 'Lahore'),
(3, 'Computer Arts', 'Karachi');
INSERT INTO Students (StdID, StdName, StdAddress, DeptID)
Values
(101, 'Rabiya', 'Islamabad', 1),
(102, 'Talha', 'Rawalpindi', 2),
(103, 'Suleman', 'Lahore', 3),
(104, 'Aman', 'Peshawar', 1),
(105, 'Zainab', 'Karachi', 2);
SELECT * FROM Department;
SELECT *FROM Students;
SELECT StdID, StdName
FROM Students;
SELECT * FROM Students
WHERE DeptID = 1;
UPDATE Students
SET StdAddress = 'Faislabad'
Where StdID = 105;
SELECT * From Students;
DELETE FROM Students
WHERE StdID = 104;
SELECT * FROM Students;



 
