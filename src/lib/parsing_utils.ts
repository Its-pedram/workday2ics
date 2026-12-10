import { readFirstWorksheet, type Worksheet } from './xlsx';

export interface Course {
	courseName: string;
	credits: number;
	format: string;
	instructor: string;
	startDate: Date;
	endDate: Date;
	meetingDays: Array<string>;
	startTime: string;
	endTime: string;
	location: string;
}

interface MeetingPattern {
	startDate?: Date;
	endDate?: Date;
	meetingDays: string;
	startTime: string;
	endTime: string;
	location: string;
}

export class WorkdayCal {
	static courses: Course[];

	static readonly COLS_MAP: { [key: string]: string } = {
		'Course Listing': 'B',
		Drop: 'C',
		Swap: 'D',
		Credits: 'E',
		'Grading Basis': 'F',
		Section: 'G',
		'Registration Status': 'H',
		'Instructional Format': 'I',
		'Delivery Mode': 'J',
		'Meeting Patterns': 'K',
		Instructor: 'L',
		'Start Date': 'M',
		'End Date': 'N'
	};

	static readonly DAY_MAPPING: { [key: string]: string } = {
		Sun: 'SU',
		Mon: 'MO',
		Tue: 'TU',
		Wed: 'WE',
		Thu: 'TH',
		Fri: 'FR',
		Sat: 'SA'
	};

	/**
	 * Parses the Workday calendar file and returns an array of courses.
	 * @param file - The Workday calendar file to parse.
	 * @returns A promise that resolves to an array of Course objects, or undefined if the file is invalid.
	 */
	static async parseWorkdayCal(file: File): Promise<Course[] | undefined> {
		let calWorksheet = await readFirstWorksheet(await file.arrayBuffer());

		if (!calWorksheet || !this.validateWorksheet(calWorksheet)) {
			alert('Invalid Workday calendar xlsx! Please refer to the help button below.');
			return;
		}

		this.courses = this.parseCourses(calWorksheet);
		return this.courses;
	}

	/**
	 * Parses the courses from the given Excel worksheet.
	 *
	 * @param calWorksheet - The Excel worksheet containing the course data.
	 * @returns One Course per meeting pattern (allows us to exclude midterm breaks)
	 */
	static parseCourses(calWorksheet: Worksheet): Array<Course> {
		let courses: Array<Course> = [];
		for (let i = 4; i <= calWorksheet.rowCount; i++) {
			const cell = (column: string) => calWorksheet.getCell(i, this.COLS_MAP[column]);
			const dateCell = (column: string) => {
				const serial = cell(column);
				if (typeof serial !== 'number') {
					throw new Error(
						`Row ${i}: expected a date in "${column}", got ${JSON.stringify(serial)}`
					);
				}
				// Excel dates have no time zone: keep the calendar date, at local midnight.
				const date = calWorksheet.toDate(serial);
				return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
			};

			if (cell('Meeting Patterns') === null) continue;
			for (const meetingPattern of this.parseMeetingPatterns(cell('Meeting Patterns') as string)) {
				courses.push({
					courseName: cell('Section') as string,
					credits: cell('Credits') as number,
					format: cell('Instructional Format') as string,
					instructor: ((cell('Instructor') as string) || 'Prof. TBA').replace(/\n\n/g, ', '),
					startDate: meetingPattern.startDate ?? dateCell('Start Date'),
					endDate: meetingPattern.endDate ?? dateCell('End Date'),
					meetingDays: meetingPattern.meetingDays.split(' ').map((day) => this.DAY_MAPPING[day]),
					startTime: meetingPattern.startTime,
					endTime: meetingPattern.endTime,
					location: meetingPattern.location
				});
			}
		}
		return courses;
	}

	/**
	 * Parses a Meeting Patterns cell, which has one line per date range, e.g.
	 * "2027-01-06 - 2027-02-10 | Mon Wed | 2:00 p.m. - 3:30 p.m. | UBCV | Building | Floor: 1 | Room: 101".
	 *
	 * @param meetingPatterns - The string value of the cell.
	 * @returns One MeetingPattern per line. Dates are undefined if the line has no date range.
	 */
	static parseMeetingPatterns(meetingPatterns: string): MeetingPattern[] {
		return meetingPatterns
			.split('\n')
			.filter((line) => line.trim())
			.map((line) => {
				let pattern = line.split(' | ');
				let dates = /^\s*(\d{4}-\d{2}-\d{2}) - (\d{4}-\d{2}-\d{2})\s*$/.exec(pattern[0]);
				return {
					startDate: dates ? this.convertToDate(dates[1]) : undefined,
					endDate: dates ? this.convertToDate(dates[2]) : undefined,
					meetingDays: this.cleanPattern(pattern[1]),
					startTime: this.cleanPattern(pattern[2].split(' - ')[0]),
					endTime: this.cleanPattern(pattern[2].split(' - ')[1]),
					location: pattern[3] ? `${pattern[4]} | ${pattern[5]} | ${pattern[6]}` : 'Roomless'
				};
			});
	}

	/**
	 * Removes all occurrences of the '|' character from the given pattern and trims any leading or trailing whitespace.
	 *
	 * @param pattern - The pattern to clean.
	 * @returns The cleaned pattern.
	 */
	static cleanPattern(pattern: string): string {
		return pattern.replace(/\|/g, '').trim();
	}

	/**
	 * Validates the given worksheet by comparing the column names with the expected column names.
	 * @param calWorksheet - The worksheet to validate.
	 * @returns A boolean indicating whether the worksheet is valid or not.
	 */
	static validateWorksheet(calWorksheet: Worksheet): boolean {
		const COLS = calWorksheet.getRowValues(3);
		for (let i = 0; i < Object.keys(this.COLS_MAP).length; i++) {
			if (COLS[i] !== Object.keys(this.COLS_MAP)[i]) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Converts a string representation of a date to a Date object.
	 * @param date - The string representation of the date in the format "YYYY-MM-DD".
	 * @returns A Date object representing the given date.
	 */
	static convertToDate(date: string): Date {
		let dateSegments = date.split('-');
		return new Date(Number(dateSegments[0]), Number(dateSegments[1]) - 1, Number(dateSegments[2]));
	}
}
