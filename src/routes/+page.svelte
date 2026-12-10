<script lang="ts">
	import DropZone from './Components/DropZone.svelte';
	import Modal from './Components/HelpBtn.svelte';
	import { WorkdayCal } from '#lib/parsing_utils.js';
	import { iCalendar } from '#lib/ics_utils.js';
	import Footer from './Components/Footer.svelte';
	import HelpBtn from './Components/HelpBtn.svelte';

	/**
	 * Handles the selection of a file and processes it.
	 * @param {Event} event - The event object representing the file selection.
	 */
	async function handleFileSelected(event: Event) {
		let calendarXlsx: File = (event as CustomEvent).detail;
		if (
			!calendarXlsx ||
			calendarXlsx.type !== 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
		) {
			alert('Please upload a valid .xlsx file');
			return;
		}

		let courses;
		try {
			courses = await WorkdayCal.parseWorkdayCal(calendarXlsx);
		} catch (error) {
			console.error('Error parsing calendar file:', error);
			alert(
				'There was an error processing your calendar. Check console & open an issue on Github.'
			);
			return;
		}

		if (courses && courses.length > 0) {
			try {
				await iCalendar.generateCalendarFile(courses);
			} catch (error) {
				console.error('Error generating calendar file:', error);
				alert(
					'There was an error generating an ics file. Check console & open an issue on Github.'
				);
			}
		} else {
			alert(
				'No courses with meeting patterns. This would be the case if all of your courses are asynchronous.'
			);
		}
	}
</script>

<div class="page">
	<main>
		<div class="text-center">
			<h1 class="text-3xl font-inter" style="color: white;">Welcome to Workday2ics!</h1>

			<p style="color: white;">
				This is a simple tool to convert your Workday calendar (.xlsx) to an .ics file.
			</p>

			<p style="color: white;">🚨Always double-check your calendars for errors!🚨</p>
		</div>

		<div class="dropzone">
			<DropZone on:fileSelected={handleFileSelected} />
		</div>
	</main>

	<div class="bottom">
		<HelpBtn />
		<Footer />
	</div>
</div>

<style>
	:global(html) {
		background-color: #000;
	}

	.font-inter {
		font-family: Inter, sans-serif;
	}

	.page {
		display: flex;
		flex-direction: column;
		min-height: 100vh;
		min-height: 100dvh;
		padding: 2rem 1rem 1rem;
	}

	.bottom {
		margin-top: auto;
		padding-top: 2rem;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 1.5rem;
	}

	.dropzone {
		margin-top: 25px;
	}
</style>
